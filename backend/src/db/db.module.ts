import { Global, Inject, Injectable, Logger, Module, type OnModuleDestroy } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { APP_CONFIG, type AppConfig } from '../config/configuration';
import { DB_CREDENTIALS, DatabaseCredentials } from './db-credentials';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;
export const DB = Symbol('DB');

export function createPool(databaseUrl: string, credentials?: DatabaseCredentials): Pool {
  const pool = new Pool({ ...(credentials ?? new DatabaseCredentials(databaseUrl)).poolConfig(), max: 20, idleTimeoutMillis: 30_000, statement_timeout: 15_000 });
  // An idle connection can be dropped by the server (restart, failover, shutdown). Without a listener the pool re-emits it as an
  // unhandled 'error' event and crashes the process; the pool discards the broken client and reconnects on the next query.
  const log = new Logger('Database');
  pool.on('error', (err: Error) => log.warn(`idle PostgreSQL client error: ${err.message}`));
  // The same applies to a client checked out between two queries of a transaction: its failure surfaces on the next query.
  pool.on('connect', (client) => client.on('error', (err: Error) => log.warn(`PostgreSQL client error: ${err.message}`)));
  return pool;
}

@Injectable()
export class DbLifecycle implements OnModuleDestroy {
  constructor(@Inject('PG_POOL') private readonly pool: Pool) {}
  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    { provide: DB_CREDENTIALS, inject: [APP_CONFIG], useFactory: (c: AppConfig) => new DatabaseCredentials(c.databaseUrl, c.dbSecretArn, c.awsRegion) },
    { provide: 'PG_POOL', inject: [APP_CONFIG, DB_CREDENTIALS], useFactory: (c: AppConfig, creds: DatabaseCredentials) => createPool(c.databaseUrl, creds) },
    { provide: DB, inject: ['PG_POOL'], useFactory: (pool: Pool): Database => drizzle(pool, { schema }) },
    DbLifecycle,
  ],
  exports: [DB, 'PG_POOL', DB_CREDENTIALS],
})
export class DbModule {}
