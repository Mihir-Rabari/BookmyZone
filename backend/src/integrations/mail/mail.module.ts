import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { MAIL_SENDER, type MailSender } from './mail-sender';
import { DisabledMailSender, SmtpMailSender } from './smtp-mail-sender';

export function createMailSender(c: AppConfig): MailSender {
  return c.mail.smtpUrl && c.mail.from ? new SmtpMailSender({ url: c.mail.smtpUrl, from: c.mail.from }) : new DisabledMailSender();
}

@Global()
@Module({ providers: [{ provide: MAIL_SENDER, inject: [APP_CONFIG], useFactory: createMailSender }], exports: [MAIL_SENDER] })
export class MailModule {}
