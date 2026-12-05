/** Offset (ms) of a time zone from UTC at an instant. */
function tzOffsetMs(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at).map((p) => [p.type, p.value]));
  return Date.UTC(Number(parts['year']), Number(parts['month']) - 1, Number(parts['day']), Number(parts['hour']), Number(parts['minute']), Number(parts['second'])) - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * First instant after the local calendar day that is `plusDays` days after the venue's current day
 * (plusDays 0 = the end of today). Memberships ending before it, and after now, expire inside the window.
 */
export function localDayEnd(now: Date, timeZone: string, plusDays: number): Date {
  const off = tzOffsetMs(now, timeZone);
  const local = new Date(now.getTime() + off);
  const midnightLocalUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + plusDays + 1);
  let guess = new Date(midnightLocalUtc - off);
  guess = new Date(midnightLocalUtc - tzOffsetMs(guess, timeZone)); // correct across a DST change
  return guess;
}
