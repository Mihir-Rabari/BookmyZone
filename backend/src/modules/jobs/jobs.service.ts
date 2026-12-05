import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, lt, lte, or, sql } from 'drizzle-orm';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { DB, type Database } from '../../db/db.module';
import { jobRuns } from '../../db/schema';

export type JobHandler = (payload: Record<string, unknown>) => Promise<Record<string, unknown> | void>;

export const MAX_ATTEMPTS = 5;
export const LEASE_MS = 5 * 60_000;
const BACKOFF_BASE_MS = 5_000;
const BACKOFF_CAP_MS = 15 * 60_000;

export const backoffMs = (attempt: number): number => Math.min(BACKOFF_BASE_MS * 2 ** (attempt - 1), BACKOFF_CAP_MS);

/**
 * Durable job queue on PostgreSQL (docs/backend/background-jobs.md). A job is one `job_runs` row with a unique
 * (kind, dedupe_key), so enqueueing the same logical job twice stores one row. Workers claim with
 * `FOR UPDATE SKIP LOCKED` and a lease; an expired lease (crashed worker) makes the job claimable again.
 * Handlers must be idempotent: a job that is retried or re-run after a lost lease may execute twice, and the
 * handler's own locks and keys keep the effect single. Redis is not required for correctness.
 */
@Injectable()
export class JobsService {
  private readonly logger = new Logger('Jobs');
  private readonly handlers = new Map<string, JobHandler>();

  constructor(@Inject(DB) private readonly db: Database, private readonly clock: ClockService) {}

  register(kind: string, handler: JobHandler): void {
    this.handlers.set(kind, handler);
  }

  hasHandler(kind: string): boolean {
    return this.handlers.has(kind);
  }

  /** Returns true when a new row was stored, false when the same (kind, dedupeKey) already exists. */
  async enqueue(kind: string, dedupeKey: string, payload: Record<string, unknown> = {}, opts: { runAt?: Date; tx?: Tx } = {}): Promise<boolean> {
    const r = opts.tx ?? this.db;
    const rows = await r.insert(jobRuns).values({ kind, dedupeKey, payload, runAt: opts.runAt ?? this.clock.now() }).onConflictDoNothing().returning({ id: jobRuns.id });
    return rows.length > 0;
  }

  /** Claims the next due job (or a job whose lease expired) in one short transaction. */
  private async claim(kinds: string[]): Promise<typeof jobRuns.$inferSelect | null> {
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(jobRuns)
        .where(and(
          sql`${jobRuns.kind} in (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})`,
          or(and(sql`${jobRuns.state} in ('queued','retry')`, lte(jobRuns.runAt, now)), and(eq(jobRuns.state, 'running'), lt(jobRuns.leaseUntil, now))),
        ))
        .orderBy(jobRuns.runAt, jobRuns.id).limit(1).for('update', { skipLocked: true });
      if (!row) return null;
      const attempts = row.attempts + 1;
      if (attempts > MAX_ATTEMPTS) {
        const [dead] = await tx.update(jobRuns).set({ state: 'dead', leaseUntil: null, lastError: row.lastError ?? 'lease expired repeatedly', updatedAt: now }).where(eq(jobRuns.id, row.id)).returning();
        this.logger.error(`job ${row.kind} ${row.id} moved to dead letter after ${row.attempts} attempts`);
        return { ...dead!, state: 'dead' as const, attempts: -1 };
      }
      const [claimed] = await tx.update(jobRuns).set({ state: 'running', attempts, leaseUntil: new Date(now.getTime() + LEASE_MS), heartbeatAt: now, updatedAt: now }).where(eq(jobRuns.id, row.id)).returning();
      return claimed!;
    });
  }

  /** Runs at most one due job. Returns false when nothing was due. */
  async runOne(): Promise<boolean> {
    const kinds = [...this.handlers.keys()];
    if (kinds.length === 0) return false;
    const job = await this.claim(kinds);
    if (!job) return false;
    if (job.attempts === -1) return true;
    const handler = this.handlers.get(job.kind)!;
    try {
      const result = await handler((job.payload ?? {}) as Record<string, unknown>);
      await this.db.update(jobRuns).set({ state: 'succeeded', leaseUntil: null, lastError: null, payload: sql`${jobRuns.payload} || ${JSON.stringify({ result: result ?? null })}::jsonb`, updatedAt: this.clock.now() }).where(eq(jobRuns.id, job.id));
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      const dead = job.attempts >= MAX_ATTEMPTS;
      this.logger.warn(`job ${job.kind} ${job.id} attempt ${job.attempts} failed: ${message}`);
      await this.db.update(jobRuns).set({
        state: dead ? 'dead' : 'retry', leaseUntil: null, lastError: message,
        runAt: dead ? job.runAt : new Date(this.clock.now().getTime() + backoffMs(job.attempts)), updatedAt: this.clock.now(),
      }).where(eq(jobRuns.id, job.id));
    }
    return true;
  }

  /** Runs due jobs until none are left or `max` have run. */
  async drain(max = 100): Promise<number> {
    let n = 0;
    while (n < max && (await this.runOne())) n++;
    return n;
  }

  /** Redacted health summary: counts and timestamps only (no payloads, no error text). */
  async status(): Promise<{
    generatedAt: string;
    queue: { queued: number; running: number; retry: number; dead: number; oldestDueLagSeconds: number };
    kinds: { kind: string; lastSuccessAt: string | null; failing: number; dead: number }[];
  }> {
    const now = this.clock.now();
    const counts = await this.db.execute(sql`select state::text as state, count(*)::int as n from job_runs group by state`);
    const by = new Map((counts.rows as { state: string; n: number }[]).map((r) => [r.state, r.n]));
    const lag = await this.db.execute(sql`select coalesce(extract(epoch from (${now}::timestamptz - min(run_at))), 0)::int as s from job_runs where state in ('queued','retry') and run_at <= ${now}`);
    const kinds = await this.db.execute(sql`
      select kind, max(updated_at) filter (where state = 'succeeded') as last_success,
             count(*) filter (where state = 'retry')::int as failing, count(*) filter (where state = 'dead')::int as dead
      from job_runs group by kind order by kind`);
    return {
      generatedAt: now.toISOString(),
      queue: { queued: by.get('queued') ?? 0, running: by.get('running') ?? 0, retry: by.get('retry') ?? 0, dead: by.get('dead') ?? 0, oldestDueLagSeconds: Number((lag.rows[0] as { s: number }).s) },
      kinds: (kinds.rows as { kind: string; last_success: Date | string | null; failing: number; dead: number }[]).map((k) => ({
        kind: k.kind, lastSuccessAt: k.last_success ? new Date(k.last_success).toISOString() : null, failing: k.failing, dead: k.dead,
      })),
    };
  }
}
