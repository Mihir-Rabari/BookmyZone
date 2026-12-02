export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Day = (typeof DAYS)[number];

export interface DayDraft {
  closed: boolean;
  open: string;
  close: string;
}
export interface HoursDraft {
  days: Record<Day, DayDraft>;
  holidays: { date: string; name: string }[];
  closures: { from: string; to: string; reason: string }[];
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function draftFromValues(values: Record<string, unknown>): HoursDraft {
  const days = {} as Record<Day, DayDraft>;
  for (const d of DAYS) {
    const v = values[d];
    days[d] = isRecord(v) && typeof v.open === "string" && typeof v.close === "string" && v.closed !== true
      ? { closed: false, open: v.open, close: v.close }
      : { closed: true, open: "10:00", close: "22:00" };
  }
  const rows = (v: unknown) => (Array.isArray(v) ? v.filter(isRecord) : []);
  return {
    days,
    holidays: rows(values.holidays).map((h) => ({ date: String(h.date ?? ""), name: String(h.name ?? "") })),
    closures: rows(values.closures).map((c) => ({ from: String(c.from ?? ""), to: String(c.to ?? ""), reason: String(c.reason ?? "") })),
  };
}

/** A day that closes at or before its opening time runs past midnight. */
export const isOvernight = (d: DayDraft) => !d.closed && TIME.test(d.open) && TIME.test(d.close) && d.close < d.open;

export function validateHours(d: HoursDraft): { errors: Record<string, string>; values: Record<string, unknown> | null } {
  const errors: Record<string, string> = {};
  for (const day of DAYS) {
    const v = d.days[day];
    if (v.closed) continue;
    if (!TIME.test(v.open)) errors[`${day}.open`] = "Enter a time as HH:MM";
    if (!TIME.test(v.close)) errors[`${day}.close`] = "Enter a time as HH:MM";
    if (TIME.test(v.open) && TIME.test(v.close) && v.open === v.close) errors[`${day}.close`] = "Closing time must differ from opening time";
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
  for (const day of DAYS) values[day] = d.days[day].closed ? { closed: true } : { open: d.days[day].open, close: d.days[day].close };
  values.holidays = d.holidays.map((h) => ({ date: h.date, name: h.name.trim() }));
  values.closures = d.closures.map((c) => ({ from: c.from, to: c.to, reason: c.reason.trim() }));
  return { errors, values };
}
