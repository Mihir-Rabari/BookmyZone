import { and, desc, eq } from 'drizzle-orm';
import { auditEvents, bookings, quotes } from '../../db/schema';
import type { Reader } from './booking-context.service';

type BookingRow = typeof bookings.$inferSelect;

/**
 * "Other" as the booking has it now, or null when it plays a catalogue game or no game. The latest game change decides; without one the quote the
 * booking was made from does. `name` is the free text staff typed when they switched to Other (null for a customer's Other from the quote).
 */
export async function gameChoiceOf(r: Reader, venueId: string, b: Pick<BookingRow, 'id' | 'gameId' | 'quoteId'>): Promise<{ name: string | null } | null> {
  if (b.gameId) return null;
  const [ev] = await r.select({ after: auditEvents.afterRedacted }).from(auditEvents)
    .where(and(eq(auditEvents.venueId, venueId), eq(auditEvents.entityType, 'booking'), eq(auditEvents.entityId, b.id), eq(auditEvents.action, 'booking.game_changed'))).orderBy(desc(auditEvents.occurredAt)).limit(1);
  if (ev) {
    const a = (ev.after ?? {}) as { gameChoice?: string | null; otherGameName?: string | null };
    return a.gameChoice === 'other' ? { name: a.otherGameName ?? null } : null;
  }
  const [q] = await r.select({ snapshot: quotes.resourceSnapshot }).from(quotes).where(eq(quotes.id, b.quoteId)).limit(1);
  return ((q?.snapshot ?? {}) as { gameChoice?: string | null }).gameChoice === 'other' ? { name: null } : null;
}
