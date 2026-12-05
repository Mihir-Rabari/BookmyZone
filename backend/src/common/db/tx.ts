import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable } from '@nestjs/common';
import { DB, type Database } from '../../db/db.module';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** True while code runs inside a TxService transaction callback. Gateway adapters refuse to do network I/O then (B-016). */
const openTx = new AsyncLocalStorage<true>();
export const inOpenTransaction = (): boolean => openTx.getStore() === true;
export function assertNoOpenTransaction(what: string): void {
  if (inOpenTransaction()) throw new Error(`${what} was called inside an open database transaction; gateway I/O must happen outside transactions`);
}

const RETRYABLE = new Set(['40001', '40P01']);

export function pgCode(err: unknown): string | undefined {
  let e: unknown = err;
  for (let i = 0; i < 4 && e && typeof e === 'object'; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

export function pgConstraint(err: unknown): string | undefined {
  let e: unknown = err;
  for (let i = 0; i < 4 && e && typeof e === 'object'; i++) {
    const c = (e as { constraint?: unknown }).constraint;
    if (typeof c === 'string') return c;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Runs `fn` in one transaction; retries serialization failures and deadlocks (bounded). */
@Injectable()
export class TxService {
  constructor(@Inject(DB) readonly db: Database) {}

  async run<T>(fn: (tx: Tx) => Promise<T>, opts: { maxAttempts?: number } = {}): Promise<T> {
    const max = opts.maxAttempts ?? 4;
    for (let attempt = 1; ; attempt++) {
      try {
        return await openTx.run(true, () => this.db.transaction(fn));
      } catch (err) {
        const code = pgCode(err);
        if (code && RETRYABLE.has(code) && attempt < max) {
          await new Promise((r) => setTimeout(r, 10 * attempt + Math.random() * 20));
          continue;
        }
        throw err;
      }
    }
  }
}
