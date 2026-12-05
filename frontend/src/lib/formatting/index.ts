import type { Money } from "@/lib/api/schemas";

/** Format a minor-unit money value. BigInt avoids float errors for large amounts. */
export function formatMoney(m: Money, locale = "en-IN"): string {
  const minor = BigInt(m.amountMinor);
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const decimal = `${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
  // Intl.NumberFormat formats decimal strings exactly (no float rounding).
  const formatted = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: m.currency,
    minimumFractionDigits: 2,
  }).format(decimal as unknown as number);
  return negative ? `-${formatted}` : formatted;
}

/** Money that may be absent (a booking without a priced total). */
export const formatMoneyOrNone = (m: Money | null | undefined, locale = "en-IN"): string => (m ? formatMoney(m, locale) : "No total");

export const money = (amountMinor: number | bigint | string, currency = "INR"): Money => ({
  amountMinor: String(amountMinor),
  currency,
});

/** 90 -> "1 h 30 min". */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} min`;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
}

/** Countdown/timer text from a number of seconds: 3725 -> "1:02:05". */
export function formatTimer(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

/** Format an ISO UTC instant in the venue timezone. */
export function formatInstant(
  iso: string,
  timeZone: string,
  opts: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" },
  locale = "en-IN",
): string {
  return new Intl.DateTimeFormat(locale, { ...opts, timeZone }).format(new Date(iso));
}
