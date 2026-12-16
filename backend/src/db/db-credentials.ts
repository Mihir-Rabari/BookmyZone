import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { Logger } from '@nestjs/common';
import { parse } from 'pg-connection-string';
import type { PoolConfig } from 'pg';

export const DB_CREDENTIALS = Symbol('DB_CREDENTIALS');

/** How long a fetched password is reused. A rotation is picked up within this time. */
export const REREAD_AFTER_MS = 60_000;

export type SecretFetcher = (secretArn: string) => Promise<string>;

const fromSecretsManager = (region: string | undefined): SecretFetcher => {
  const client = new SecretsManagerClient(region ? { region } : {});
  return async (arn) => {
    const out = await client.send(new GetSecretValueCommand({ SecretId: arn }));
    const password = (JSON.parse(out.SecretString ?? '{}') as { password?: string }).password;
    if (!password) throw new Error('the database secret has no password');
    return password;
  };
};

/**
 * The database password. With DB_SECRET_ARN set (production: the RDS-managed master secret, which AWS rotates every 7 days) the password is
 * read from Secrets Manager, reused for a minute and re-read after that, so a rotation never needs a redeploy. If Secrets Manager cannot be
 * reached the last good password (or, at first, the one in DATABASE_URL) is used. Without DB_SECRET_ARN the password in DATABASE_URL is used as is.
 */
export class DatabaseCredentials {
  private readonly log = new Logger('DatabaseCredentials');
  private cached: { value: string; at: number } | null = null;
  private inflight: Promise<string> | null = null;

  constructor(
    private readonly databaseUrl: string,
    private readonly secretArn?: string,
    region?: string,
    private readonly fetcher: SecretFetcher = fromSecretsManager(region),
    private readonly now: () => number = Date.now,
  ) {}

  get rotating(): boolean { return !!this.secretArn; }

  private urlPassword(): string { return decodeURIComponent(new URL(this.databaseUrl).password); }

  /** Forget the cached password so the next connection reads the secret again (call after the database rejected a login). */
  invalidate(): void { this.cached = null; }

  async password(): Promise<string> {
    if (!this.secretArn) return this.urlPassword();
    if (this.cached && this.now() - this.cached.at < REREAD_AFTER_MS) return this.cached.value;
    this.inflight ??= this.fetcher(this.secretArn)
      .then((value) => {
        if (this.cached && this.cached.value !== value) this.log.log('database password changed in the secret; using the new one');
        this.cached = { value, at: this.now() };
        return value;
      })
      .catch((err: unknown) => {
        this.log.warn(`could not read the database secret: ${err instanceof Error ? err.message : String(err)}`);
        if (this.cached) { this.cached = { value: this.cached.value, at: this.now() - REREAD_AFTER_MS + 10_000 }; return this.cached.value; } // retry in 10 s
        return this.urlPassword();
      })
      .finally(() => { this.inflight = null; });
    return this.inflight;
  }

  /** DATABASE_URL with the current password, for tools that need a plain URL (pg_dump, one-off clients). */
  async url(): Promise<string> {
    if (!this.secretArn) return this.databaseUrl;
    const u = new URL(this.databaseUrl);
    u.password = encodeURIComponent(await this.password());
    return u.toString();
  }

  /** Pool options for new connections. The password is a function so every new connection gets the current one. */
  poolConfig(): PoolConfig {
    if (!this.secretArn) return { connectionString: this.databaseUrl };
    const p = parse(this.databaseUrl);
    return {
      host: p.host ?? undefined, port: p.port ? Number(p.port) : undefined, user: p.user, database: p.database ?? undefined,
      ssl: p.ssl as PoolConfig['ssl'], password: () => this.password(),
    };
  }
}
