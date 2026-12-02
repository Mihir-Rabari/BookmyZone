import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, lt } from 'drizzle-orm';
import { DB, type Database } from '../../db/db.module';
import { auditEvents } from '../../db/schema';
import { redact } from './redact';

export interface AuditInput {
  orgId?: string | null;
  venueId?: string | null;
  actorUserId?: string | null;
  actorLabel?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  correlationId?: string | null;
}

type Executor = Pick<Database, 'insert'>;

@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Pass the transaction handle so the audit row commits atomically with the mutation. */
  async record(input: AuditInput, tx: Executor = this.db): Promise<void> {
    await tx.insert(auditEvents).values({
      orgId: input.orgId ?? null,
      venueId: input.venueId ?? null,
      actorUserId: input.actorUserId ?? null,
      actorLabel: input.actorLabel ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      reason: input.reason ?? null,
      beforeRedacted: input.before === undefined ? null : redact(input.before),
      afterRedacted: input.after === undefined ? null : redact(input.after),
      correlationId: input.correlationId ?? null,
    });
  }

  async list(venue: { id: string; orgId: string }, opts: { limit: number; before?: Date }) {
    const rows = await this.db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.orgId, venue.orgId),
          eq(auditEvents.venueId, venue.id),
          opts.before ? lt(auditEvents.occurredAt, opts.before) : undefined,
        ),
      )
      .orderBy(desc(auditEvents.occurredAt), desc(auditEvents.id))
      .limit(opts.limit + 1);
    const items = rows.slice(0, opts.limit);
    const next = rows.length > opts.limit ? items[items.length - 1]?.occurredAt.toISOString() ?? null : null;
    return { items, nextCursor: next };
  }
}
