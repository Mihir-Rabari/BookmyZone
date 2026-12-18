import type { AttentionCase, LiveFloor, Money, Report } from "@/lib/api/schemas";
import { AMBER_SECONDS, clock, RED_SECONDS } from "@/features/live-floor/timers";

type FloorStation = LiveFloor["stations"][number];

/** Colour language of the dashboard, the same everywhere: live green, ending soon amber, overrun red, free neutral, offline blue. */
export type ChipKind = "live" | "ending" | "over" | "free" | "booked" | "offline";

export interface ChipState {
  kind: ChipKind;
  /** Short status word for the chip and its accessible name. */
  label: string;
  /** Right-hand detail: "12:05" left, "+03:12" over, or empty. */
  detail: string;
}

/** What one station chip shows, from the server's floor snapshot and the server's "now" (ms). */
export function chipState(s: FloorStation, nowMs: number | null): ChipState {
  if (s.floorStatus === "offline") return { kind: "offline", label: "Offline", detail: "" };
  if (s.floorStatus === "live" && s.sessionEndsAt && nowMs !== null) {
    const remaining = Math.floor((new Date(s.sessionEndsAt).getTime() - nowMs) / 1000);
    if (remaining < 0) return { kind: "over", label: "Overrun", detail: `+${clock(-remaining)}` };
    if (remaining <= RED_SECONDS) return { kind: "over", label: "Ending", detail: clock(remaining) };
    if (remaining <= AMBER_SECONDS) return { kind: "ending", label: "Ending soon", detail: clock(remaining) };
    return { kind: "live", label: "In session", detail: clock(remaining) };
  }
  if (s.floorStatus === "live") return { kind: "live", label: "In session", detail: "" };
  if (s.floorStatus === "hold" || s.floorStatus === "booked" || s.currentBooking || s.upcomingBooking) {
    return { kind: "booked", label: s.floorStatus === "hold" ? "On hold" : "Booked", detail: "" };
  }
  return { kind: "free", label: "Free", detail: "" };
}

const METHOD_KEYS: { method: "cash" | "upi" | "online"; re: RegExp }[] = [
  { method: "cash", re: /cash/i },
  { method: "upi", re: /upi/i },
  { method: "online", re: /online|razorpay|card/i },
];
const isMoney = (v: unknown): v is Money => typeof v === "object" && v !== null && "amountMinor" in v;

/**
 * Revenue split by payment method, read from the revenue report summary when the server provides it
 * (keys containing cash / upi / online). Returns [] when it does not, so the UI leaves the block out.
 */
export function revenueByMethod(summary: Report["summary"] | undefined): { method: "cash" | "upi" | "online"; money: Money; minor: number }[] {
  if (!summary) return [];
  const out: { method: "cash" | "upi" | "online"; money: Money; minor: number }[] = [];
  for (const { method, re } of METHOD_KEYS) {
    const hit = Object.entries(summary).find(([k, v]) => re.test(k) && isMoney(v));
    if (hit) {
      const money = hit[1] as Money;
      out.push({ method, money, minor: Number(money.amountMinor) });
    }
  }
  return out.filter((r) => Number.isFinite(r.minor) && r.minor > 0);
}

/** The oldest open cases first: the ones waiting longest are the ones to look at. */
export function topAttention(cases: AttentionCase[], n = 3): AttentionCase[] {
  return [...cases].sort((a, b) => new Date(a.openedAt).getTime() - new Date(b.openedAt).getTime()).slice(0, n);
}
