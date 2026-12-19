/** Venue-timezone helpers for datetime-local inputs. ISO instants stay UTC on the wire. */

const partsFormat = (timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

function zonedParts(ms: number, timeZone: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of partsFormat(timeZone).formatToParts(new Date(ms))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  if (out.hour === 24) out.hour = 0;
  return out;
}

/** Offset in ms of `timeZone` from UTC at the instant `ms`. */
function offsetMs(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** ISO instant -> "YYYY-MM-DDTHH:mm" wall clock in the venue timezone. */
export function isoToZonedLocal(iso: string, timeZone: string): string {
  const p = zonedParts(new Date(iso).getTime(), timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** "YYYY-MM-DDTHH:mm" wall clock in the venue timezone -> ISO UTC instant, or null when invalid. */
export function zonedLocalToIso(local: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let guess = naive - offsetMs(naive, timeZone);
  guess = naive - offsetMs(guess, timeZone);
  const d = new Date(guess);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Venue-local business date "YYYY-MM-DD" of an instant. */
export function isoToZonedDate(iso: string, timeZone: string): string {
  return isoToZonedLocal(iso, timeZone).slice(0, 10);
}

/** Start (00:00) of a venue-local date as an ISO instant. */
export function zonedDateStartIso(date: string, timeZone: string): string {
  return zonedLocalToIso(`${date}T00:00`, timeZone) ?? new Date(`${date}T00:00:00Z`).toISOString();
}

/** Add whole days to a "YYYY-MM-DD" date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Seconds remaining until `target`, measured against a server-derived "now". */
export function secondsUntil(target: string, serverNowMs: number): number {
  return Math.max(0, Math.ceil((new Date(target).getTime() - serverNowMs) / 1000));
}

/**
 * The next 15 minute boundary at or after `from`. The backend only accepts starts on the slot grid
 * (policy booking_rules, 15 minutes by default), so the wizard starts from a valid time instead of "now".
 */
export function nextQuarterHour(from: Date): Date {
  const q = 15 * 60_000;
  return new Date(Math.ceil(from.getTime() / q) * q);
}

/** Default start of a new booking: the first grid slot that is at least `leadMinutes` from now. */
export function defaultStartIso(leadMinutes: number, now: Date = new Date()): string {
  return nextQuarterHour(new Date(now.getTime() + leadMinutes * 60_000)).toISOString();
}
