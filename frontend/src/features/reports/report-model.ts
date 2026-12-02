import type { Money, Report } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";

/** Report types requested from the API. PROVISIONAL until the OpenAPI document names them. */
export const REPORT_TYPES = [
  { value: "revenue", label: "Revenue" },
  { value: "occupancy", label: "Occupancy" },
  { value: "peak_hours", label: "Peak hours" },
  { value: "popular_games", label: "Popular games" },
  { value: "memberships", label: "Memberships" },
  { value: "loyalty", label: "Loyalty" },
] as const;
export type ReportType = (typeof REPORT_TYPES)[number]["value"];
export const isReportType = (v: string): v is ReportType => REPORT_TYPES.some((t) => t.value === v);

export const MAX_RANGE_DAYS = 366;

/** "revenueMinor" -> "Revenue", "peak_hour" -> "Peak hour". */
export function humanize(key: string): string {
  const base = key.replace(/Minor$/, "").replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return base.charAt(0).toUpperCase() + base.slice(1);
}
export const isMoneyKey = (k: string) => k.endsWith("Minor");

export interface ChartModel {
  xKey: string;
  /** Series in minor currency units (axis and tooltip format as money). */
  moneySeries: { key: string; label: string }[];
  /** Plain counts (bookings, hours, minutes). */
  countSeries: { key: string; label: string }[];
  data: Record<string, string | number>[];
}

/** Derive chart structure from whatever series the API returned. No values are invented. */
export function buildChartModel(series: Report["series"]): ChartModel {
  const first = series[0];
  if (!first) return { xKey: "", moneySeries: [], countSeries: [], data: [] };
  const keys = Object.keys(first);
  const xKey = keys.find((k) => typeof first[k] === "string") ?? keys[0];
  const numeric = keys.filter((k) => k !== xKey && typeof first[k] === "number");
  return {
    xKey,
    moneySeries: numeric.filter(isMoneyKey).map((key) => ({ key, label: humanize(key) })),
    countSeries: numeric.filter((k) => !isMoneyKey(k)).map((key) => ({ key, label: humanize(key) })),
    data: series.map((row) => ({ ...row })),
  };
}

const isMoney = (v: unknown): v is Money => typeof v === "object" && v !== null && "amountMinor" in v;

export function summaryEntries(summary: Report["summary"]): { key: string; label: string; value: string }[] {
  return Object.entries(summary).map(([key, v]) => ({
    key,
    label: humanize(key),
    value: isMoney(v) ? formatMoney(v) : typeof v === "number" ? v.toLocaleString("en-IN") : String(v),
  }));
}

export function currencyOf(report: Report | undefined): string {
  const m = report && Object.values(report.summary).find(isMoney);
  return m ? m.currency : "INR";
}

export const moneyAxis = (currency: string) => (v: number) => formatMoney({ amountMinor: String(Math.round(v)), currency });

/** Inclusive day count between two YYYY-MM-DD dates. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function validateRange(from: string, to: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return "Pick both dates";
  if (to < from) return "The end date is before the start date";
  if (daysBetween(from, to) > MAX_RANGE_DAYS) return `Choose a range of at most ${MAX_RANGE_DAYS} days`;
  return null;
}
