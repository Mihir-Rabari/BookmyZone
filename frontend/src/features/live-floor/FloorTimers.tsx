"use client";

import { Icon } from "@/design-system/icons";
import { useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { arrivalTimer, barToneClass, clock, idleState, sessionTimer, toneClass, type TimerTone } from "./timers";

/** Thin bar of reserved time used. Decorative: the same facts are in the text, so it is hidden from assistive tech. */
export function TimerBar({ percent, tone, className }: { percent: number; tone: TimerTone; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("h-2 w-full overflow-hidden rounded-full bg-surface-muted", className)} data-testid="timer-bar" data-percent={percent}>
      <div className={cn("h-full rounded-full motion-safe:transition-[width] motion-safe:duration-1000 motion-safe:ease-linear", barToneClass[tone])} style={{ width: `${percent}%` }} />
    </div>
  );
}

/**
 * The running-session timer: a large countdown to the booked end that turns amber in the last 10 minutes,
 * red in the last 5 and when overrunning (then it counts up, "+03:12"). `role="timer"` with aria-live off:
 * assistive tech reads it on demand and never announces each second.
 */
export function SessionClock({
  label,
  startedAt,
  endsAt,
  fallbackStartAt,
  nowMs,
  customerName,
  layout = "card",
}: {
  /** Names the timer for assistive tech, for example the station name. */
  label: string;
  startedAt: string | null;
  endsAt: string;
  fallbackStartAt?: string | null;
  nowMs: number;
  customerName?: string | null;
  layout?: "card" | "row";
}) {
  const venue = useVenue();
  const t = sessionTimer({ startedAt, endsAt, nowMs, fallbackStartAt });
  const at = (iso: string) => formatInstant(iso, venue.timezone, { timeStyle: "short" });
  const started = startedAt ?? fallbackStartAt ?? null;
  const row = layout === "row";
  return (
    <div className={cn("flex flex-col gap-1.5", row && "min-w-40")} data-testid="session-clock" data-tone={t.tone}>
      {t.ended ? (
        <p className="inline-flex w-fit items-center gap-1 rounded-md bg-tone-danger-bg px-2 py-0.5 text-sm font-semibold text-tone-danger-fg" data-testid="session-ended">
          <Icon name="warning" className="h-3.5 w-3.5" />
          {t.endedLabel}
        </p>
      ) : null}
      <div className="flex items-baseline gap-2">
        <span
          role="timer"
          aria-live="off"
          aria-atomic="true"
          aria-label={`${label}: ${t.spoken}`}
          className={cn("font-semibold tabular-nums leading-none", row ? "text-xl" : "text-4xl", toneClass[t.tone], t.tone === "red" && "motion-safe:animate-pulse")}
        >
          {t.display}
        </span>
        <span className={cn("text-sm", t.overrun ? "font-medium text-tone-danger-fg" : "text-foreground-muted")}>
          {t.overrun ? "over" : "left"}
          {t.tone !== "normal" ? (
            <span className="ml-1.5 inline-flex items-center gap-0.5 font-medium">
              <Icon name="warning" className="h-3.5 w-3.5" />
              <span className="sr-only">{t.overrun ? "Overrunning" : t.tone === "red" ? "Ending very soon" : "Ending soon"}</span>
            </span>
          ) : null}
        </span>
      </div>
      <TimerBar percent={t.percent} tone={t.tone} />
      <p className="text-xs text-foreground-muted tabular-nums">
        {started ? `Started ${at(started)}` : "Start time not recorded"} <span aria-hidden="true">·</span> ends {at(endsAt)}
        {customerName ? <span className="sr-only"> for {customerName}</span> : null}
      </p>
      {t.overrun ? <p className="text-xs text-foreground-muted">Past the booked end. Complete the session to free the station. No overtime is charged.</p> : null}
    </div>
  );
}

/** Booked but the customer has not arrived: counts down to the start, then counts up the lateness against the show-up grace. */
export function ArrivalClock({ label, startAt, nowMs, graceMinutes }: { label: string; startAt: string; nowMs: number; graceMinutes: number }) {
  const t = arrivalTimer({ startAt, nowMs, graceMinutes });
  const late = t.kind === "late";
  return (
    <div className="flex flex-col gap-0.5" data-testid="arrival-clock" data-tone={t.tone}>
      <p className={cn("flex items-baseline gap-2", toneClass[t.tone])}>
        <span className="text-sm font-medium">{late ? "Late by" : "Starts in"}</span>
        <span role="timer" aria-live="off" aria-atomic="true" aria-label={`${label}: ${late ? "late by" : "starts in"} ${t.display}`} className="text-2xl font-semibold tabular-nums leading-none">
          {t.display}
        </span>
      </p>
      {late ? (
        <p className={cn("text-xs", t.pastGrace ? "font-medium text-tone-danger-fg" : "text-foreground-muted")}>
          {t.pastGrace
            ? `Past the ${graceMinutes} min show-up grace by ${clock(-t.graceLeftSec)}. The station can be released.`
            : `Show-up grace ends in ${clock(t.graceLeftSec)} (${graceMinutes} min grace).`}
        </p>
      ) : null}
    </div>
  );
}

/** An idle station: how long until its next booking, amber when the gap is short. */
export function IdleClock({ nextStartAt, nowMs }: { nextStartAt: string | null; nowMs: number }) {
  const s = idleState({ nextStartAt, nowMs });
  return (
    <p className={cn("text-sm", s.kind === "free" ? "text-foreground-muted" : toneClass[s.tone], s.tone !== "normal" && "font-medium")} data-testid="idle-clock" data-tone={s.tone}>
      {s.tone === "amber" ? <Icon name="warning" className="mr-1 inline h-3.5 w-3.5" /> : null}
      {s.kind === "starts_in" ? <span role="timer" aria-live="off" className="tabular-nums">{s.text}</span> : s.text}
      {s.kind === "free" ? "." : null}
    </p>
  );
}
