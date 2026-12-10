import { createTransport, type Transporter } from 'nodemailer';
import { MailError, type MailMessage, type MailReceipt, type MailSender } from './mail-sender';

const ADDRESS = /^[^\s<>()[\],;:\\"@]+@[^\s<>()[\],;:\\"@]+\.[^\s<>()[\],;:\\"@]+$/;
const NO_NEWLINES = /[\r\n]/;

export interface SmtpMailOptions {
  /** `smtp://user:pass@host:587` or `smtps://...`. */
  url: string;
  from: string;
}

/** SMTP adapter. Never logs or returns the SMTP URL (it carries credentials). */
export class SmtpMailSender implements MailSender {
  readonly kind = 'smtp' as const;
  private readonly transport: Transporter;

  constructor(private readonly opts: SmtpMailOptions, transport?: Transporter) {
    this.transport = transport ?? createTransport({ url: opts.url, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 });
  }

  async send(message: MailMessage): Promise<MailReceipt> {
    const to = Array.isArray(message.to) ? message.to : [message.to];
    if (to.length === 0 || to.some((a) => !ADDRESS.test(a) || NO_NEWLINES.test(a))) throw new MailError('invalid recipient address', 'invalid_message');
    if (NO_NEWLINES.test(message.subject) || message.subject.length === 0 || message.subject.length > 300) throw new MailError('invalid subject', 'invalid_message');
    try {
      const info = await this.transport.sendMail({ from: this.opts.from, to, subject: message.subject, text: message.text, ...(message.html ? { html: message.html } : {}), ...(message.attachments?.length ? { attachments: message.attachments } : {}) });
      return { messageId: String(info.messageId), accepted: (info.accepted as unknown[]).map(String) };
    } catch (err) {
      // The SDK error can echo the connection URL; keep only the SMTP code.
      const code = (err as { responseCode?: number; code?: string }).responseCode ?? (err as { code?: string }).code ?? 'unknown';
      throw new MailError(`smtp delivery failed (${String(code)})`, 'delivery_failed');
    }
  }
}

export class DisabledMailSender implements MailSender {
  readonly kind = 'disabled' as const;
  send(_message: MailMessage): Promise<MailReceipt> {
    return Promise.reject(new MailError('mail is not configured (set SMTP_URL and MAIL_FROM)', 'not_configured'));
  }
}
