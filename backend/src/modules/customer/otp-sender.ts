import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppException } from '../../common/errors/app-exception';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';

/**
 * Delivers sign-in OTPs. MSG91 (https://docs.msg91.com/otp) is the real channel; outside production, with no MSG91 key configured,
 * a development sender logs the code and the API echoes it back so the flow can be exercised without sending SMS.
 */
@Injectable()
export class OtpSender {
  private readonly log = new Logger('OtpSender');

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** 'dev' means the code is returned to the caller instead of (not in addition to) being texted. */
  get kind(): 'msg91' | 'dev' | 'unconfigured' {
    const { msg91AuthKey, msg91TemplateId } = this.config.customer;
    if (msg91AuthKey && msg91TemplateId) return 'msg91';
    return this.config.nodeEnv === 'production' ? 'unconfigured' : 'dev';
  }

  async send(phoneE164: string, code: string): Promise<void> {
    const kind = this.kind;
    if (kind === 'unconfigured') throw new AppException('DEPENDENCY_UNAVAILABLE', 'SMS delivery is not configured');
    if (kind === 'dev') {
      this.log.warn(`[dev otp] ${phoneE164} -> ${code}`);
      return;
    }
    // MSG91 wants the number with country code and no plus sign.
    const mobile = phoneE164.replace(/^\+/, '');
    const url = new URL('https://control.msg91.com/api/v5/otp');
    url.searchParams.set('template_id', this.config.customer.msg91TemplateId!);
    url.searchParams.set('mobile', mobile);
    url.searchParams.set('otp', code);
    url.searchParams.set('otp_expiry', '5');
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { authkey: this.config.customer.msg91AuthKey!, 'content-type': 'application/json', accept: 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new AppException('DEPENDENCY_UNAVAILABLE', 'Could not reach the SMS provider; try again');
    }
    const body = (await res.json().catch(() => null)) as { type?: string; message?: string } | null;
    if (!res.ok || body?.type === 'error') {
      this.log.error(`MSG91 rejected the OTP request (HTTP ${res.status}): ${body?.message ?? 'no message'}`);
      throw new AppException('DEPENDENCY_UNAVAILABLE', 'Could not send the OTP; try again shortly');
    }
  }
}
