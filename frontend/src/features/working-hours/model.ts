export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Day = (typeof DAYS)[number];

export interface WindowDraft {
  open: string;
  close: string;
}
/** A day has any number of opening windows (split shifts). Closed means none. */
export interface DayDraft {
  closed: boolean;
  windows: WindowDraft[];
}
export interface HoursDraft {
  days: Record<Day, DayDraft>;
  holidays: { date: string; name: string }[];
  closures: { from: string; to: string; reason: string }[];
}

export const DEFAULT_WINDOW: WindowDraft = { open: "10:00", close: "22:00" };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function draftFromValues(values: Record<string, unknown>): HoursDraft {
  const days = {} as Record<Day, DayDraft>;
  for (const d of DAYS) {
    const v = values[d];
    const windows = isRecord(v) && v.closed !== true && Array.isArray(v.windows) ? v.windows.filter(isRecord).map((w) => ({ open: String(w.open ?? ""), close: String(w.close ?? "") })) : [];
    days[d] = windows.length > 0 ? { closed: false, windows } : { closed: true, windows: [{ ...DEFAULT_WINDOW }] };
  }
  const rows = (v: unknown) => (Array.isArray(v) ? v.filter(isRecord) : []);
  return {
    days,
    holidays: rows(values.holidays).map((h) => ({ date: String(h.date ?? ""), name: String(h.name ?? "") })),
    closures: rows(values.closures).map((c) => ({ from: String(c.from ?? ""), to: String(c.to ?? ""), reason: String(c.reason ?? "") })),
  };
}

/** A window that closes before its opening time runs past midnight. */
export const isOvernight = (w: WindowDraft) => TIME.test(w.open) && TIME.test(w.close) && w.close < w.open;

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const WEEK = 7 * 1440;
/** Minutes since Sunday 00:00 (the backend week starts on Sunday); the end is after the start for overnight windows. */
const span = (day: Day, w: WindowDraft) => {
  const start = ((DAYS.indexOf(day) + 1) % 7) * 1440 + mins(w.open);
  return { start, end: start + (mins(w.close) - mins(w.open) + 1440) % 1440 };
};

export function validateHours(d: HoursDraft): { errors: Record<string, string>; values: Record<string, unknown> | null } {
  const errors: Record<string, string> = {};
  for (const day of DAYS) {
    const v = d.days[day];
    if (v.closed) continue;
    if (v.windows.length === 0) errors[`${day}.windows`] = "Add an opening window or mark the day closed";
    v.windows.forEach((w, i) => {
      if (!TIME.test(w.open)) errors[`${day}.${i}.open`] = "Enter a time as HH:MM";
      if (!TIME.test(w.close)) errors[`${day}.${i}.close`] = "Enter a time as HH:MM";
      if (TIME.test(w.open) && TIME.test(w.close) && w.open === w.close) errors[`${day}.${i}.close`] = "Closing time must differ from opening time";
    });
  }
  // Windows may not overlap, including an overnight window running into the next day and Sunday wrapping to Monday.
  const all = DAYS.flatMap((day) => (d.days[day].closed ? [] : d.days[day].windows.map((w, i) => ({ day, i, w })))).filter(({ day, i, w }) => !errors[`${day}.${i}.open`] && !errors[`${day}.${i}.close`] && TIME.test(w.open) && TIME.test(w.close));
  for (let a = 0; a < all.length; a++) {
    for (let b = a + 1; b < all.length; b++) {
      const x = span(all[a].day, all[a].w);
      const y = span(all[b].day, all[b].w);
      if ([0, WEEK, -WEEK].some((o) => x.start < y.end + o && y.start + o < x.end)) {
        const hit = all[b];
        errors[`${hit.day}.${hit.i}.open`] ||= "Opening windows must not overlap";
      }
    }
  }
  const seen = new Set<string>();
  d.holidays.forEach((h, i) => {
    if (!DATE.test(h.date)) errors[`holidays.${i}.date`] = "Choose a date";
    else if (seen.has(h.date)) errors[`holidays.${i}.date`] = "This date is already listed";
    else seen.add(h.date);
    if (!h.name.trim()) errors[`holidays.${i}.name`] = "Enter a name";
  });
  d.closures.forEach((c, i) => {
    if (!DATE.test(c.from)) errors[`closures.${i}.from`] = "Choose a start date";
    if (!DATE.test(c.to)) errors[`closures.${i}.to`] = "Choose an end date";
    if (DATE.test(c.from) && DATE.test(c.to) && c.to < c.from) errors[`closures.${i}.to`] = "The end date cannot be before the start date";
    if (!c.reason.trim()) errors[`closures.${i}.reason`] = "Enter a reason";
  });
  if (Object.keys(errors).length) return { errors, values: null };
  const values: Record<string, unknown> = {};
  for (const day of DAYS) values[day] = d.days[day].closed ? { closed: true } : { windows: [...d.days[day].windows].sort((a, b) => a.open.localeCompare(b.open)).map((w) => ({ open: w.open, close: w.close })) };
  values.holidays = d.holidays.map((h) => ({ date: h.date, name: h.name.trim() }));
  values.closures = d.closures.map((c) => ({ from: c.from, to: c.to, reason: c.reason.trim() }));
  return { errors, values };
}
