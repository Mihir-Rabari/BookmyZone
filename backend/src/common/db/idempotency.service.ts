import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { idempotencyKeys } from '../../db/schema';
import type { AdminRequest } from '../auth/principal';
import { AppException } from '../errors/app-exception';
import { TxService, type Tx } from './tx';

export interface IdempotentResult<T> {
  status: number;
  body: T;
}

const KEY_RE = /^[A-Za-z0-9_\-:.]{8,128}$/;
const TTL_MS = 24 * 60 * 60 * 1000;

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function readIdempotencyKey(req: AdminRequest): string {
  const raw = req.headers['idempotency-key'];
  const key = Array.isArray(raw) ? raw[0] : raw;
  if (!key || !KEY_RE.test(key)) {
    throw new AppException('INVALID_INPUT', 'A valid Idempotency-Key header (8-128 URL-safe characters) is required', {
      fieldErrors: [{ path: 'Idempotency-Key', message: 'required, 8-128 characters of [A-Za-z0-9_-:.]', code: 'required' }],
    });
  }
  return key;
}

/**
 * Idempotent mutations. The key row is inserted in the SAME transaction as the mutation, so
 * (a) a rolled-back mutation leaves no key behind and may be retried, and (b) two concurrent requests with
 * the same key serialize on the unique index: the loser blocks until the winner commits, then replays its stored response.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly txs: TxService) {}

  async run<T>(
    req: AdminRequest,
    body: unknown,
    work: (tx: Tx) => Promise<IdempotentResult<T>>,
  ): Promise<IdempotentResult<T> & { replayed: boolean }> {
    const key = readIdempotencyKey(req);
    const venue = req.venue!;
    const actor = req.principal!.userId;
    const route = `${req.method} ${req.path}`;
    const requestHash = createHash('sha256').update(canonicalJson(body ?? {})).digest('hex');
    return this.txs.run(async (tx) => {
      const inserted = await tx
        .insert(idempotencyKeys)
        .values({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, route, key, requestHash, expiresAt: new Date(Date.now() + TTL_MS) })
        .onConflictDoNothing()
        .returning({ id: idempotencyKeys.id });
      if (inserted.length === 0) {
        const [row] = await tx
          .select()
          .from(idempotencyKeys)
          .where(and(eq(idempotencyKeys.orgId, venue.orgId), eq(idempotencyKeys.actorUserId, actor), eq(idempotencyKeys.route, route), eq(idempotencyKeys.key, key)))
          .limit(1);
        if (!row) throw new AppException('INTERNAL_ERROR', 'Idempotency state unavailable');
        if (row.requestHash !== requestHash) {
          throw new AppException('IDEMPOTENCY_MISMATCH', 'This Idempotency-Key was already used with a different request');
        }
        return { status: row.responseStatus ?? 200, body: row.responseRef as T, replayed: true };
      }
      const result = await work(tx);
      await tx
        .update(idempotencyKeys)
        .set({ responseStatus: result.status, responseRef: result.body as never, updatedAt: new Date() })
        .where(eq(idempotencyKeys.id, inserted[0]!.id));
      return { ...result, replayed: false };
    });
  }

  /** Controller helper: runs `work` idempotently and applies the first execution's HTTP status (replays add Idempotency-Replayed). */
  async respond<T>(req: AdminRequest, res: Response, body: unknown, status: number, work: (tx: Tx) => Promise<T>): Promise<T> {
    const r = await this.run(req, body, async (tx): Promise<IdempotentResult<T>> => ({ status, body: await work(tx) }));
    res.status(r.status);
    if (r.replayed) res.setHeader('Idempotency-Replayed', 'true');
    return r.body;
  }
}
