/**
 * An early start, a late start or an overrun of up to this many minutes is allowed and never opens an Attention case.
 * Staff still see the session as "Ended" on the Live Floor; only a longer overrun opens the `overrun` case.
 */
export const SESSION_TOLERANCE_MINUTES = 10;

/** True when ending at `end` is past the booked end by MORE than the tolerance (a case is needed). */
export function overrunNeedsAttention(end: Date, scheduledEndAt: Date): boolean {
  return end.getTime() - scheduledEndAt.getTime() > SESSION_TOLERANCE_MINUTES * 60_000;
}
