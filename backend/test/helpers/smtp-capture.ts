import type { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
import { simpleParser, type ParsedMail } from 'mailparser';

export interface CapturedMail { from: string; to: string[]; parsed: ParsedMail; authUser: string | null }

/** Tiny in-process SMTP listener (smtp-server) that stores every accepted message. Optional AUTH PLAIN/LOGIN check. */
export class SmtpCapture {
  readonly mails: CapturedMail[] = [];
  private server: SMTPServer | null = null;
  port = 0;

  constructor(private readonly credentials?: { user: string; pass: string }) {}

  get url(): string {
    const auth = this.credentials ? `${encodeURIComponent(this.credentials.user)}:${encodeURIComponent(this.credentials.pass)}@` : '';
    return `smtp://${auth}127.0.0.1:${this.port}`;
  }

  async start(): Promise<void> {
    const creds = this.credentials;
    this.server = new SMTPServer({
      authOptional: !creds,
      disabledCommands: ['STARTTLS'],
      allowInsecureAuth: true,
      onAuth: (auth, _s, cb) => (creds && auth.username === creds.user && auth.password === creds.pass ? cb(null, { user: auth.username }) : cb(new Error('Invalid credentials'))),
      onData: (stream, session, cb) => {
        simpleParser(stream).then((parsed) => {
          this.mails.push({
            from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
            to: session.envelope.rcptTo.map((r) => r.address), parsed,
            authUser: (session.user as string | undefined) ?? null,
          });
          cb();
        }, cb);
      },
    });
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
    this.port = ((this.server.server as unknown as { address(): AddressInfo }).address()).port;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}
