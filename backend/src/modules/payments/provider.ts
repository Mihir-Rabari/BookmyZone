import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { assertNoOpenTransaction } from '../../common/db/tx';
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
/** A refund as the gateway lists it; `idempotencyKey` is the key we attached when creating it (null for refunds made elsewhere). */
export interface ProviderRefundInfo extends ProviderRefund {
  amountMinor: number;
  idempotencyKey: string | null;
}

/** Result of a recurring (mandate) charge against an existing provider order. `failed` is a definitive decline, a thrown error is an unknown outcome. */
export interface ProviderMandateCharge {
  providerPayment: ProviderPayment;
  failureReason: string | null;
}

/** Gateway port. Only a deterministic mock and a TEST-MODE-ONLY Razorpay adapter exist; no real money is ever moved. */
export interface PaymentProvider {
  readonly name: 'mock' | 'razorpay';
  /** `receipt` is the payment intent id; reconciliation finds an order the response of which was lost with findOrderByReceipt. */
  createOrder(i: { amountMinor: number; currency: string; receipt: string }): Promise<ProviderOrder>;
  findOrderByReceipt(receipt: string): Promise<ProviderOrder | null>;
  fetchPayment(providerPaymentId: string): Promise<ProviderPayment | null>;
  listOrderPayments(providerOrderId: string): Promise<ProviderPayment[]>;
  createRefund(i: { providerPaymentId: string; amountMinor: number; idempotencyKey: string }): Promise<ProviderRefund>;
  /** Refunds the gateway holds for a payment, used to settle a refund intent whose response was lost. */
  listPaymentRefunds(providerPaymentId: string): Promise<ProviderRefundInfo[]>;
  /**
   * Recurring charge against a provider order using a customer's stored mandate (autopay). `idempotencyKey` makes a repeated call return
   * the same charge. Callers check `listOrderPayments` first after an unknown outcome. Never called inside a database transaction.
   */
  chargeMandate(i: { mandateId: string; providerOrderId: string; amountMinor: number; currency: string; idempotencyKey: string }): Promise<ProviderMandateCharge>;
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
  private readonly receipts = new Map<string, string>();
  private readonly refunds = new Map<string, ProviderRefund & { providerPaymentId: string; amountMinor: number }>();
  /** Test hook: awaited after the gateway created a refund and before the response is returned (models a slow response). */
  afterRefundCreated?: (r: ProviderRefund, idempotencyKey: string) => Promise<void>;
  /** Test hook: when set, the next createRefund/createOrder performs its gateway side effect and then throws (response lost). */
  loseNextResponse = false;
  /** Counts gateway calls that created something, per kind (test hook for duplicate suppression). */
  readonly calls = { createOrder: 0, createRefund: 0, chargeMandate: 0 };
  /** When set, createRefund fails (test hook for provider outage handling). */
  failRefunds = false;
  /** Test hook: mandate ids the customer revoked at the gateway; charges against them are declined. */
  readonly revokedMandates = new Set<string>();
  /** Test hook: when set, mandate charges are declined with this reason. */
  declineMandateCharges: string | null = null;
  /** Test hook: the next mandate charge is made at the gateway and then the response is lost. */
  loseNextMandateResponse = false;
  private readonly mandateCharges = new Map<string, ProviderMandateCharge>();
  /** State the gateway reports for new refunds (test hook; `failed` models a rejected refund that is reported rather than thrown). */
  refundState: ProviderRefund['state'] = 'processed';

  constructor(private readonly keySecret: string, private readonly webhookSecret: string) {}

  async createOrder(i: { amountMinor: number; currency: string; receipt: string }): Promise<ProviderOrder> {
    assertNoOpenTransaction('createOrder');
    const prior = this.receipts.get(i.receipt);
    const o = prior ? this.orders.get(prior)! : { providerOrderId: `order_mock_${randomBytes(9).toString('hex')}`, amountMinor: i.amountMinor, currency: i.currency };
    if (!prior) {
      this.orders.set(o.providerOrderId, o);
      this.receipts.set(i.receipt, o.providerOrderId);
      this.calls.createOrder++;
    }
    if (this.loseNextResponse) { this.loseNextResponse = false; throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway is unreachable'); }
    return o;
  }
  async findOrderByReceipt(receipt: string): Promise<ProviderOrder | null> {
    assertNoOpenTransaction('findOrderByReceipt');
    const id = this.receipts.get(receipt);
    return id ? this.orders.get(id) ?? null : null;
  }
  async fetchPayment(id: string) { assertNoOpenTransaction('fetchPayment'); return this.payments.get(id) ?? null; }
  async listOrderPayments(orderId: string) { assertNoOpenTransaction('listOrderPayments'); return [...this.payments.values()].filter((p) => p.providerOrderId === orderId); }
  async listPaymentRefunds(providerPaymentId: string): Promise<ProviderRefundInfo[]> {
    assertNoOpenTransaction('listPaymentRefunds');
    return [...this.refunds.entries()].filter(([, r]) => r.providerPaymentId === providerPaymentId).map(([key, r]) => ({ providerRefundId: r.providerRefundId, state: r.state, amountMinor: r.amountMinor, idempotencyKey: key }));
  }
  async createRefund(i: { providerPaymentId: string; amountMinor: number; idempotencyKey: string }): Promise<ProviderRefund> {
    assertNoOpenTransaction('createRefund');
    if (this.failRefunds) throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway rejected the refund request');
    const existing = this.refunds.get(i.idempotencyKey);
    if (existing) return { providerRefundId: existing.providerRefundId, state: existing.state };
    const r: ProviderRefund = { providerRefundId: `rfnd_mock_${randomBytes(9).toString('hex')}`, state: this.refundState };
    this.refunds.set(i.idempotencyKey, { ...r, providerPaymentId: i.providerPaymentId, amountMinor: i.amountMinor });
    this.calls.createRefund++;
    await this.afterRefundCreated?.(r, i.idempotencyKey);
    if (this.loseNextResponse) { this.loseNextResponse = false; throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway is unreachable'); }
    return r;
  }
  async chargeMandate(i: { mandateId: string; providerOrderId: string; amountMinor: number; currency: string; idempotencyKey: string }): Promise<ProviderMandateCharge> {
    assertNoOpenTransaction('chargeMandate');
    const prior = this.mandateCharges.get(i.idempotencyKey);
    if (prior) return prior;
    const order = this.orders.get(i.providerOrderId);
    if (!order) throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway does not know this order');
    const decline = this.revokedMandates.has(i.mandateId) ? 'mandate revoked at the gateway' : this.declineMandateCharges;
    const pay = this.simulatePayment(i.providerOrderId, { amountMinor: i.amountMinor, currency: i.currency, status: decline ? 'failed' : 'captured', method: 'upi' });
    const result: ProviderMandateCharge = { providerPayment: { providerPaymentId: pay.providerPaymentId, providerOrderId: pay.providerOrderId, amountMinor: pay.amountMinor, currency: pay.currency, status: pay.status, method: pay.method }, failureReason: decline };
    this.mandateCharges.set(i.idempotencyKey, result);
    this.calls.chargeMandate++;
    if (this.loseNextMandateResponse) { this.loseNextMandateResponse = false; throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway is unreachable'); }
    return result;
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
    assertNoOpenTransaction(`${method} ${path}`);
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
    const o = await this.call<{ id: string; amount: number; currency: string }>('POST', '/orders', { amount: i.amountMinor, currency: i.currency, receipt: i.receipt, notes: { intent_receipt: i.receipt } });
    if (!o) throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway did not create the order');
    return { providerOrderId: o.id, amountMinor: o.amount, currency: o.currency };
  }
  /** UNVERIFIED against live Razorpay (B-004): relies on GET /orders?receipt= filtering exactly by receipt. */
  async findOrderByReceipt(receipt: string): Promise<ProviderOrder | null> {
    const r = await this.call<{ items: { id: string; amount: number; currency: string; receipt?: string }[] }>('GET', `/orders?receipt=${encodeURIComponent(receipt)}&count=5`);
    const o = (r?.items ?? []).find((x) => x.receipt === receipt);
    return o ? { providerOrderId: o.id, amountMinor: o.amount, currency: o.currency } : null;
  }
  /** UNVERIFIED against live Razorpay (B-004): relies on refund `notes.intent_key` being echoed by GET /payments/:id/refunds. */
  async listPaymentRefunds(providerPaymentId: string): Promise<ProviderRefundInfo[]> {
    const r = await this.call<{ items: { id: string; amount: number; status: string; notes?: Record<string, unknown> | unknown[] }[] }>('GET', `/payments/${encodeURIComponent(providerPaymentId)}/refunds?count=100`);
    return (r?.items ?? []).map((x) => {
      const key = x.notes && !Array.isArray(x.notes) && typeof x.notes['intent_key'] === 'string' ? x.notes['intent_key'] : null;
      return { providerRefundId: x.id, amountMinor: x.amount, idempotencyKey: key, state: x.status === 'processed' ? 'processed' : x.status === 'failed' ? 'failed' : 'processing' };
    });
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
    const r = await this.call<{ id: string; status: string }>('POST', `/payments/${encodeURIComponent(i.providerPaymentId)}/refund`, { amount: i.amountMinor, notes: { intent_key: i.idempotencyKey } }, { 'X-Refund-Idempotency': i.idempotencyKey });
    if (!r) throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway did not create the refund');
    return { providerRefundId: r.id, state: r.status === 'processed' ? 'processed' : r.status === 'failed' ? 'failed' : 'processing' };
  }
  /**
   * UNVERIFIED against live Razorpay (test mode only, never exercised in CI): recurring charge via POST /payments/create/recurring on an
   * existing order. The stored mandate id must be `<customer_id>|<token_id>` (Razorpay needs both). Razorpay's own duplicate protection is the
   * order (an order can be paid once), and callers look the order's payments up before repeating a call.
   */
  async chargeMandate(i: { mandateId: string; providerOrderId: string; amountMinor: number; currency: string; idempotencyKey: string }): Promise<ProviderMandateCharge> {
    const [customerId, tokenId] = i.mandateId.split('|');
    if (!customerId || !tokenId) throw new AppException('INVALID_INPUT', 'A Razorpay mandate id must look like customer_id|token_id');
    const r = await this.call<{ razorpay_payment_id?: string }>('POST', '/payments/create/recurring', {
      email: 'autopay@bookmyzone.invalid', contact: '0000000000', amount: i.amountMinor, currency: i.currency, order_id: i.providerOrderId,
      customer_id: customerId, token: tokenId, recurring: '1', description: 'Membership renewal', notes: { intent_key: i.idempotencyKey },
    });
    const paymentId = r?.razorpay_payment_id;
    if (!paymentId) throw new AppException('DEPENDENCY_UNAVAILABLE', 'The payment gateway did not return a recurring payment');
    // The create call only submits the charge; the settled status comes from the payment itself (webhook or reconciliation confirm it too).
    const p = await this.fetchPayment(paymentId);
    if (!p) throw new AppException('DEPENDENCY_UNAVAILABLE', 'The recurring payment is not visible yet');
    return { providerPayment: p, failureReason: p.status === 'failed' ? 'declined by the gateway' : null };
  }
  verifyPaymentSignature(orderId: string, paymentId: string, signature: string): boolean {
    return safeEqualHex(hmacHex(this.keySecret, `${orderId}|${paymentId}`), signature);
  }
  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    return !!signature && safeEqualHex(hmacHex(this.webhookSecret, rawBody), signature);
  }
}
