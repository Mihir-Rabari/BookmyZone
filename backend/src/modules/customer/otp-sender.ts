import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppException } from '../../common/errors/app-exception';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';

const ENDPOINT = 'https://api.connectotp.com/v1/otp';
/** Must match OTP_TTL_SECONDS (300) in customer-auth.service.ts: the SMS tells the customer how long the code lasts. */
const OTP_VALID_MINUTES = 5;

/**
 * Delivers sign-in OTPs through ConnectOTP (https://docs.connectotp.com): we generate the code, ConnectOTP texts it on a DLT route.
 * An sk_test_ key runs the whole call without sending anything. Only when CUSTOMER_OTP_DEV_ECHO is set, and never in production, does the
 * API echo the code back for a test key or no key. Otherwise the code leaves the server only as an SMS: with no live key, sending fails.
 */
@Injectable()
export class OtpSender {
  private readonly log = new Logger('OtpSender');

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private get key(): string | undefined {
    return this.config.customer.connectOtpSecretKey;
  }

  private get production(): boolean {
    return this.config.nodeEnv === 'production';
  }

  /** 'connectotp' calls the provider; 'dev' only logs the code; 'unconfigured' refuses (production without a live key). */
  get kind(): 'connectotp' | 'dev' | 'unconfigured' {
    const key = this.key;
    if (key && !(this.production && key.startsWith('sk_test_'))) return 'connectotp';
    return !this.production && this.config.customer.otpDevEcho ? 'dev' : 'unconfigured';
  }

  /** True when no SMS reaches the customer (no key, or a test key), so the code is returned to the caller instead. Never in production. */
  get echoesCode(): boolean {
    return !this.production && this.config.customer.otpDevEcho && (this.kind === 'dev' || Boolean(this.key?.startsWith('sk_test_')));
  }

  async send(phoneE164: string, code: string): Promise<void> {
    const kind = this.kind;
    if (kind === 'unconfigured') throw new AppException('DEPENDENCY_UNAVAILABLE', 'SMS delivery is not configured');
    if (kind === 'dev') {
      this.log.warn(`[dev otp] ${phoneE164} -> ${code}`);
      return;
    }
    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json', accept: 'application/json', 'idempotency-key': randomUUID() },
        body: JSON.stringify({ phone: phoneE164, code, valid_minutes: OTP_VALID_MINUTES }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new AppException('DEPENDENCY_UNAVAILABLE', 'Could not reach the SMS provider; try again');
    }
    if (res.ok) {
      if (this.echoesCode) this.log.warn(`[test key, no SMS sent] ${phoneE164} -> ${code}`);
      return;
    }
    const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string; request_id?: string } } | null;
    const err = body?.error;
    this.log.error(`ConnectOTP rejected the OTP request (HTTP ${res.status}, ${err?.code ?? 'no code'}, request ${err?.request_id ?? '-'}): ${err?.message ?? 'no message'}`);
    if (err?.code === 'invalid_phone') throw new AppException('INVALID_INPUT', 'Enter a valid Indian mobile number', { fieldErrors: [{ path: 'phone', message: 'not an Indian mobile number', code: 'invalid' }] });
    if (err?.code === 'phone_rate_limited') throw new AppException('RATE_LIMITED', 'Too many codes sent to this number. Try again in an hour.');
    throw new AppException('DEPENDENCY_UNAVAILABLE', 'Could not send the OTP; try again shortly');
  }
}
