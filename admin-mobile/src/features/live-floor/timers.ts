/**
 * Pure timer maths for the Live Floor and booking detail. Everything takes the server's "now" in
 * milliseconds, so the same station always reads the same on every screen and every device clock.
 */

/** Last 10 minutes: amber. Last 5 minutes and overrun: red. */
export const AMBER_SECONDS = 10 * 60;
export const RED_SECONDS = 5 * 60;
/** An idle station whose next booking starts within this many minutes shows an amber warning. */
export const SHORT_GAP_MINUTES = 30;
/** Within this many minutes a coming booking switches from "free for" to a ticking "starts in". */
export const STARTS_IN_MINUTES = 15;

export type TimerTone = "normal" | "amber" | "red";

/** 75 -> "01:15", 3725 -> "1:02:05". Never negative. */
export function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 130 -> "2 h 10 m", 25 -> "25 min". Whole minutes, rounded up so "0 min" never shows. */
export function gapText(totalSeconds: number): string {
  const min = Math.max(1, Math.ceil(totalSeconds / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} m`;
}

const secondsBetween = (fromMs: number, toMs: number) => Math.floor((toMs - fromMs) / 1000);

export interface SessionTimerState {
  remainingSec: number;
  overrun: boolean;
  overSec: number;
  ended: boolean;
  endedLabel: string | null;
  elapsedSec: number;
  totalSec: number;
  percent: number;
  tone: TimerTone;
  display: string;
  spoken: string;
}

export function sessionTimer(args: { startedAt: string | null; endsAt: string; nowMs: number; fallbackStartAt?: string | null }): SessionTimerState {
  const endMs = new Date(args.endsAt).getTime();
  const startIso = args.startedAt ?? args.fallbackStartAt ?? null;
  const startMs = startIso ? new Date(startIso).getTime() : endMs;
  const remainingSec = secondsBetween(args.nowMs, endMs);
  const overrun = remainingSec < 0;
  const overSec = overrun ? -remainingSec : 0;
  const totalSec = Math.max(0, secondsBetween(startMs, endMs));
  const elapsedSec = Math.max(0, secondsBetween(startMs, args.nowMs));
  const percent = totalSec === 0 ? 100 : Math.min(100, Math.max(0, Math.round((elapsedSec / totalSec) * 100)));
  const tone: TimerTone = overrun || remainingSec <= RED_SECONDS ? "red" : remainingSec <= AMBER_SECONDS ? "amber" : "normal";
  const overMin = Math.floor(overSec / 60);
  return {
    remainingSec,
    overrun,
    overSec,
    ended: overrun,
    endedLabel: overrun ? (overMin < 1 ? "Ended, just now" : `Ended, +${overMin}m over`) : null,
    elapsedSec,
    totalSec,
    percent,
    tone,
    display: overrun ? `+${clock(overSec)}` : clock(remainingSec),
    spoken: overrun ? `${clock(overSec)} over the booked time` : `${clock(remainingSec)} left`,
  };
}

export type ArrivalTimerState =
  | { kind: "starts_in"; seconds: number; display: string; tone: TimerTone }
  | { kind: "late"; seconds: number; display: string; tone: TimerTone; graceLeftSec: number; pastGrace: boolean };

export function arrivalTimer(args: { startAt: string; nowMs: number; graceMinutes: number }): ArrivalTimerState {
  const diff = secondsBetween(args.nowMs, new Date(args.startAt).getTime());
  if (diff > 0) return { kind: "starts_in", seconds: diff, display: clock(diff), tone: diff <= STARTS_IN_MINUTES * 60 ? "amber" : "normal" };
  const late = -diff;
  const graceLeftSec = args.graceMinutes * 60 - late;
  const pastGrace = graceLeftSec < 0;
  return { kind: "late", seconds: late, display: clock(late), graceLeftSec, pastGrace, tone: pastGrace ? "red" : "amber" };
}

export type IdleState =
  | { kind: "free"; text: string; tone: "normal" }
  | { kind: "gap"; text: string; tone: TimerTone; seconds: number }
  | { kind: "starts_in"; text: string; tone: TimerTone; seconds: number };

export function idleState(args: { nextStartAt: string | null; nowMs: number }): IdleState {
  if (!args.nextStartAt) return { kind: "free", text: "Free now", tone: "normal" };
  const seconds = secondsBetween(args.nowMs, new Date(args.nextStartAt).getTime());
  if (seconds <= STARTS_IN_MINUTES * 60) return { kind: "starts_in", text: `Starts in ${clock(Math.max(0, seconds))}`, tone: "amber", seconds };
  const short = seconds <= SHORT_GAP_MINUTES * 60;
  const text = seconds >= 3600 ? `Free for ${gapText(seconds)}` : `Next booking in ${gapText(seconds)}`;
  return { kind: "gap", text, tone: short ? "amber" : "normal", seconds };
}

export function endingSoonestKey(s: {
  floorStatus: string;
  sessionEndsAt: string | null;
  currentBooking: { currentStartAt: string } | null;
  upcomingBooking: { currentStartAt: string } | null;
}): [number, number] {
  if (s.sessionEndsAt && s.floorStatus === "live") return [0, new Date(s.sessionEndsAt).getTime()];
  if (s.currentBooking) return [1, new Date(s.currentBooking.currentStartAt).getTime()];
  if (s.upcomingBooking) return [2, new Date(s.upcomingBooking.currentStartAt).getTime()];
  if (s.floorStatus === "available") return [3, 0];
  return [4, 0];
}
