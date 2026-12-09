/**
 * Pure arithmetic for booking charges (extending a live session, ending it early). Integer minor units (paise) only.
 */

/**
 * Minutes still left in the booked window when a session ends, and the minutes that count as played (reserved - unused).
 * Whole minutes of unused time only: a part-minute left over counts as played, so rounding never favours giving money back.
 * Overrun (ending after the booked end) leaves nothing unused. The window is the booked one, so a late arrival does not turn the minutes the
 * customer missed into a credit.
 */
export function unusedWindow(scheduledEndMs: number, actualEndMs: number, reservedMinutes: number): { unusedMinutes: number; playedMinutes: number } {
  const left = Math.floor((scheduledEndMs - actualEndMs) / 60_000);
  const unusedMinutes = Math.max(0, Math.min(reservedMinutes, left));
  return { unusedMinutes, playedMinutes: reservedMinutes - unusedMinutes };
}

/**
 * Proportional share of what was billed for time that belongs to the unused minutes: floor(billed * unused / reserved), exact with BigInt.
 * `billedMinor` is the amount payable for the time (quote total, which is already net of reward and included-membership minutes, plus extensions),
 * so minutes that were covered by a benefit never turn into money. Floor keeps `credit + kept = billed` with the odd paisa staying with the venue,
 * and the result never exceeds `billedMinor`.
 */
export function proRataCreditMinor(billedMinor: number, reservedMinutes: number, unusedMinutes: number): number {
  if (!Number.isSafeInteger(billedMinor) || billedMinor <= 0 || reservedMinutes <= 0 || unusedMinutes <= 0) return 0;
  const unused = Math.min(unusedMinutes, reservedMinutes);
  return Number((BigInt(billedMinor) * BigInt(unused)) / BigInt(reservedMinutes));
}

/**
 * Money to hand back for an early end: the credit, but only what was really paid in excess of the reduced bill. A booking that was only
 * part paid gets back nothing (the credit just shrinks what is still owed); a fully paid one gets back the whole credit. Never negative, never
 * more than the credit, never more than the money kept (captured minus refunded).
 */
export function refundableCreditMinor(creditMinor: number, billedMinor: number, keptMinor: number): number {
  const overpaid = keptMinor - (billedMinor - creditMinor);
  return Math.max(0, Math.min(creditMinor, overpaid, keptMinor));
}
