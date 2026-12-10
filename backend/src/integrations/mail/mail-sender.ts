export interface MailMessage {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
}

export interface MailReceipt {
  messageId: string;
  accepted: string[];
}

/**
 * Port for outbound email. Consumers (for example a future password-reset flow) depend on `MAIL_SENDER` and
 * `MailSender` only. Implementations: SMTP (nodemailer) and a disabled sender that fails loudly when no SMTP
 * settings exist.
 */
export interface MailSender {
  readonly kind: 'smtp' | 'disabled';
  send(message: MailMessage): Promise<MailReceipt>;
}

export const MAIL_SENDER = Symbol('MAIL_SENDER');

export class MailError extends Error {
  constructor(message: string, readonly code: 'not_configured' | 'invalid_message' | 'delivery_failed') {
    super(message);
    this.name = 'MailError';
  }
}
