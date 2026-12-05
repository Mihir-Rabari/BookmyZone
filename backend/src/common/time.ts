const dtfCache = new Map<string, Intl.DateTimeFormat>();

function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    dtfCache.set(tz, f);
  }
  return f;
}

export interface LocalParts {
  date: string; // YYYY-MM-DD
  minutes: number; // minutes since local midnight
  weekday: number; // 0 = Sunday
}

export function localParts(at: Date, tz: string): LocalParts {
  const p = Object.fromEntries(dtf(tz).formatToParts(at).map((x) => [x.type, x.value]));
  const date = `${p['year']}-${p['month']}-${p['day']}`;
  const minutes = Number(p['hour']) * 60 + Number(p['minute']);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return { date, minutes, weekday };
}

/** Local wall-clock (date + minutes since midnight) to a UTC instant. */
export function zonedToUtc(date: string, minutes: number, tz: string): Date {
  const naive = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  let guess = naive;
  for (let i = 0; i < 3; i++) {
    const lp = localParts(new Date(guess), tz);
    const got = Date.parse(`${lp.date}T00:00:00Z`) + lp.minutes * 60_000;
    guess += naive - got;
  }
  return new Date(guess);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function hhmmToMinutes(v: string): number {
  const [h, m] = v.split(':');
  return Number(h) * 60 + Number(m);
}

export interface WeeklyWindow {
  weekday: number;
  opensLocal: string;
  closesLocal: string;
  overnight: boolean;
}
export interface ScheduleException {
  startDate: string;
  endDate: string;
  closed: boolean;
  opensLocal?: string | null;
  closesLocal?: string | null;
}
export interface Schedule {
  weekly: WeeklyWindow[];
  exceptions: ScheduleException[];
}

function windowsForDate(schedule: Schedule, date: string, tz: string): [Date, Date][] {
  const ex = schedule.exceptions.find((e) => date >= e.startDate && date <= e.endDate);
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  const raw: { o: string; c: string; overnight: boolean }[] = ex
    ? ex.closed ? [] : [{ o: ex.opensLocal!, c: ex.closesLocal!, overnight: hhmmToMinutes(ex.closesLocal!) <= hhmmToMinutes(ex.opensLocal!) }]
    : schedule.weekly.filter((w) => w.weekday === wd).map((w) => ({ o: w.opensLocal, c: w.closesLocal, overnight: w.overnight }));
  return raw.map(({ o, c, overnight }) => [
    zonedToUtc(date, hhmmToMinutes(o), tz),
    zonedToUtc(overnight ? addDays(date, 1) : date, hhmmToMinutes(c), tz),
  ]);
}

/** True when [start,end) lies entirely within one opening window (yesterday's overnight window included). */
export function withinOpeningHours(schedule: Schedule, tz: string, start: Date, end: Date): boolean {
  const day = localParts(start, tz).date;
  for (const d of [addDays(day, -1), day]) {
    for (const [o, c] of windowsForDate(schedule, d, tz)) {
      if (start >= o && end <= c) return true;
    }
  }
  return false;
}
