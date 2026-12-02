import { addDays, zonedDateStartIso } from "@/features/bookings/time";

export type RangeKind = "day" | "week" | "month" | "custom";

export interface DateRange {
  /** Inclusive first local date. */
  fromDate: string;
  /** Inclusive last local date. */
  toDate: string;
  /** ISO instants, `to` exclusive (start of the day after toDate). */
  from: string;
  to: string;
  days: string[];
}

/** Monday on or before the given local date. */
export function startOfWeek(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 Sunday
  return addDays(date, -((dow + 6) % 7));
}

export function startOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

export function endOfMonth(date: string): string {
  const d = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
}

/** Resolve a range kind around an anchor date. Custom ranges are clamped to 62 days. */
export function resolveRange(kind: RangeKind, anchor: string, timezone: string, custom?: { from: string; to: string }): DateRange {
  let fromDate = anchor;
  let toDate = anchor;
  if (kind === "week") {
    fromDate = startOfWeek(anchor);
    toDate = addDays(fromDate, 6);
  } else if (kind === "month") {
    fromDate = startOfMonth(anchor);
    toDate = endOfMonth(anchor);
  } else if (kind === "custom") {
    fromDate = custom?.from || anchor;
    toDate = custom?.to || fromDate;
    if (toDate < fromDate) toDate = fromDate;
    const max = addDays(fromDate, 61);
    if (toDate > max) toDate = max;
  }
  const days: string[] = [];
  for (let d = fromDate; d <= toDate; d = addDays(d, 1)) days.push(d);
  return { fromDate, toDate, from: zonedDateStartIso(fromDate, timezone), to: zonedDateStartIso(addDays(toDate, 1), timezone), days };
}

/** Step the anchor by one unit of the range kind. */
export function stepAnchor(kind: RangeKind, anchor: string, dir: 1 | -1): string {
  if (kind === "week") return addDays(anchor, 7 * dir);
  if (kind === "month") {
    const d = new Date(`${startOfMonth(anchor)}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + dir);
    return d.toISOString().slice(0, 10);
  }
  return addDays(anchor, dir);
}
