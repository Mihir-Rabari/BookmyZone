import { Global, Inject, Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { APP_CONFIG, type AppConfig } from '../config/configuration';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;
export const DB = Symbol('DB');

export function createPool(databaseUrl: string): Pool {
  return new Pool({ connectionString: databaseUrl, max: 20, idleTimeoutMillis: 30_000, statement_timeout: 15_000 });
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
    { provide: 'PG_POOL', inject: [APP_CONFIG], useFactory: (c: AppConfig) => createPool(c.databaseUrl) },
    { provide: DB, inject: ['PG_POOL'], useFactory: (pool: Pool): Database => drizzle(pool, { schema }) },
    DbLifecycle,
  ],
  exports: [DB, 'PG_POOL'],
})
export class DbModule {}
