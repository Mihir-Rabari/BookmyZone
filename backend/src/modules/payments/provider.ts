import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppException } from '../../common/errors/app-exception';

export interface ProviderOrder {
  providerOrderId: string;
  amountMinor: number;
  currency: string;
}
export interface ProviderPayment {
  providerPaymentId: string;
  providerOrderId: string;
  amountMinor: number;
  currency: string;
  status: 'authorized' | 'captured' | 'failed';
  /** Provider payment instrument, e.g. upi, card. */
  method: string;
}
export interface ProviderRefund {
  providerRefundId: string;
  state: 'processing' | 'processed' | 'failed';
}

/** Gateway port. Only a deterministic mock and a TEST-MODE-ONLY Razorpay adapter exist; no real money is ever moved. */
export interface PaymentProvider {
  readonly name: 'mock' | 'razorpay';
  createOrder(i: { amountMinor: number; currency: string; receipt: string }): Promise<ProviderOrder>;
  fetchPayment(providerPaymentId: string): Promise<ProviderPayment | null>;
  listOrderPayments(providerOrderId: string): Promise<ProviderPayment[]>;
  createRefund(i: { providerPaymentId: string; amountMinor: number; idempotencyKey: string }): Promise<ProviderRefund>;
  verifyPaymentSignature(providerOrderId: string, providerPaymentId: string, signature: string): boolean;
  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean;
}
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export function hmacHex(secret: string, data: string | Buffer): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}

/** The deterministic mock gateway has publicly known secrets, so it must never serve a production deployment (cash keeps working). */
export function assertGatewayUsable(provider: Pick<PaymentProvider, 'name'>, nodeEnv: string): void {
  if (provider.name === 'mock' && nodeEnv === 'production') {
    throw new AppException('DEPENDENCY_UNAVAILABLE', 'No payment gateway is configured; configure PAYMENT_PROVIDER=razorpay with test-mode credentials');
  }
}

/** Constant-time comparison of hex signatures (length differences never short-circuit on content). */
export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

/**
 * Deterministic in-memory gateway used in development and CI. State lives in the process, so it is NOT a persistence
 * layer; tests drive it with simulatePayment()/signWebhook() exactly the way a gateway would call back.
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock' as const;
  private readonly orders = new Map<string, ProviderOrder>();
  private readonly payments = new Map<string, ProviderPayment>();
  private readonly refunds = new Map<string, ProviderRefund>();
  /** When set, createRefund fails (test hook for provider outage handling). */
  failRefunds = false;
  /** State the gateway reports for new refunds (test hook; `failed` models a rejected refund that is reported rather than thrown). */
  refundState: ProviderRefund['state'] = 'processed';

  constructor(private readonly keySecret: string, private readonly webhookSecret: string) {}

  async createOrder(i: { amountMinor: number; currency: string; receipt: string }): Promise<ProviderOrder> {
    const o = { providerOrderId: `order_mock_${randomBytes(9).toString('hex')}`, amountMinor: i.amountMinor, currency: i.currency };
    this.orders.set(o.providerOrderId, o);
    return o;
  }
  async fetchPayment(id: string) { return this.payments.get(id) ?? null; }
  async listOrderPayments(orderId: string) { return [...this.payments.values()].filter((p) => p.providerOrderId === orderId); }
  async createRefund(i: { providerPaymentId: string; amountMinor: number; idempotencyKey: string }): Promise<ProviderRefund> {
    if (this.failRefunds) throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway rejected the refund request');
    const existing = this.refunds.get(i.idempotencyKey);
    if (existing) return existing;
    const r: ProviderRefund = { providerRefundId: `rfnd_mock_${randomBytes(9).toString('hex')}`, state: this.refundState };
    this.refunds.set(i.idempotencyKey, r);
    return r;
  }
  verifyPaymentSignature(orderId: string, paymentId: string, signature: string): boolean {
    return safeEqualHex(hmacHex(this.keySecret, `${orderId}|${paymentId}`), signature);
  }
  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    return !!signature && safeEqualHex(hmacHex(this.webhookSecret, rawBody), signature);
  }

  // -- test hooks (what the gateway does on its side) --
  simulatePayment(providerOrderId: string, o: { amountMinor?: number; currency?: string; status?: ProviderPayment['status']; method?: string } = {}): ProviderPayment & { signature: string } {
    const order = this.orders.get(providerOrderId);
    if (!order) throw new Error(`unknown mock order ${providerOrderId}`);
    const p: ProviderPayment = {
      providerPaymentId: `pay_mock_${randomBytes(9).toString('hex')}`, providerOrderId, amountMinor: o.amountMinor ?? order.amountMinor,
      currency: o.currency ?? order.currency, status: o.status ?? 'captured', method: o.method ?? 'upi',
    };
    this.payments.set(p.providerPaymentId, p);
    return { ...p, signature: hmacHex(this.keySecret, `${providerOrderId}|${p.providerPaymentId}`) };
  }
  signWebhook(rawBody: string | Buffer): string { return hmacHex(this.webhookSecret, rawBody); }
}

/**
 * Razorpay adapter restricted to TEST-mode credentials (key id must start with rzp_test_, enforced in config and here).
 * NOT exercised against the live Razorpay sandbox in this repository's CI (no network or credentials): it is verified only
 * by its signature helpers; see BLOCKERS B-011.
 */
export class RazorpayTestModeProvider implements PaymentProvider {
  readonly name = 'razorpay' as const;
  private readonly auth: string;

  constructor(keyId: string, private readonly keySecret: string, private readonly webhookSecret: string, private readonly baseUrl = 'https://api.razorpay.com/v1') {
    if (!keyId.startsWith('rzp_test_')) throw new Error('Only Razorpay test-mode keys (rzp_test_) are supported; real money is never moved');
    this.auth = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T | null> {
    let res: Response;
    try {
      res = await fetch(this.baseUrl + path, { method, headers: { authorization: this.auth, 'content-type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(8_000) });
    } catch {
      throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway is unreachable');
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new AppException('DEPENDENCY_UNAVAILABLE', `The payment gateway answered ${res.status}`);
    return (await res.json()) as T;
  }
  private static mapPayment(p: { id: string; order_id: string; amount: number; currency: string; status: string; method?: string }): ProviderPayment {
    return { providerPaymentId: p.id, providerOrderId: p.order_id, amountMinor: p.amount, currency: p.currency, status: p.status === 'captured' ? 'captured' : p.status === 'failed' ? 'failed' : 'authorized', method: p.method ?? 'unknown' };
  }
  async createOrder(i: { amountMinor: number; currency: string; receipt: string }): Promise<ProviderOrder> {
    const o = await this.call<{ id: string; amount: number; currency: string }>('POST', '/orders', { amount: i.amountMinor, currency: i.currency, receipt: i.receipt });
    if (!o) throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway did not create the order');
    return { providerOrderId: o.id, amountMinor: o.amount, currency: o.currency };
  }
  async fetchPayment(id: string) {
    const p = await this.call<Parameters<typeof RazorpayTestModeProvider.mapPayment>[0]>('GET', `/payments/${encodeURIComponent(id)}`);
    return p ? RazorpayTestModeProvider.mapPayment(p) : null;
  }
  async listOrderPayments(orderId: string) {
    const r = await this.call<{ items: Parameters<typeof RazorpayTestModeProvider.mapPayment>[0][] }>('GET', `/orders/${encodeURIComponent(orderId)}/payments`);
    return (r?.items ?? []).map(RazorpayTestModeProvider.mapPayment);
  }
  async createRefund(i: { providerPaymentId: string; amountMinor: number; idempotencyKey: string }): Promise<ProviderRefund> {
    const r = await this.call<{ id: string; status: string }>('POST', `/payments/${encodeURIComponent(i.providerPaymentId)}/refund`, { amount: i.amountMinor }, { 'X-Refund-Idempotency': i.idempotencyKey });
    if (!r) throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway did not create the refund');
    return { providerRefundId: r.id, state: r.status === 'processed' ? 'processed' : r.status === 'failed' ? 'failed' : 'processing' };
  }
  verifyPaymentSignature(orderId: string, paymentId: string, signature: string): boolean {
    return safeEqualHex(hmacHex(this.keySecret, `${orderId}|${paymentId}`), signature);
  }
  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    return !!signature && safeEqualHex(hmacHex(this.webhookSecret, rawBody), signature);
  }
}
