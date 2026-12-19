import { StyleSheet, Text, View } from "react-native";
import { Icon } from "@/design-system/icons";
import { radius, useTheme } from "@/design-system/theme";
import type { LiveFloor } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import { arrivalTimer, clock, idleState, sessionTimer, type TimerTone } from "./timers";

type FloorStation = LiveFloor["stations"][number];

function useToneColor(tone: TimerTone): string {
  const theme = useTheme();
  if (tone === "red") return theme.tones.danger.fg;
  if (tone === "amber") return theme.tones.warning.fg;
  return theme.foreground;
}

function useBarColor(tone: TimerTone): string {
  const theme = useTheme();
  if (tone === "red") return theme.tones.danger.fg;
  if (tone === "amber") return theme.tones.warning.fg;
  return theme.primary;
}

export function TimerBar({ percent, tone }: { percent: number; tone: TimerTone }) {
  const theme = useTheme();
  const fillColor = useBarColor(tone);
  return (
    <View style={[styles.barTrack, { backgroundColor: theme.surfaceMuted }]}>
      <View style={[styles.barFill, { width: `${percent}%`, backgroundColor: fillColor }]} />
    </View>
  );
}

export function SessionClock({
  label,
  startedAt,
  endsAt,
  fallbackStartAt,
  nowMs,
}: {
  label: string;
  startedAt: string | null;
  endsAt: string;
  fallbackStartAt?: string | null;
  nowMs: number;
}) {
  const theme = useTheme();
  const venue = useVenue();
  const t = sessionTimer({ startedAt, endsAt, nowMs, fallbackStartAt });
  const color = useToneColor(t.tone);
  const at = (iso: string) => formatInstant(iso, venue.timezone, { timeStyle: "short" });
  const started = startedAt ?? fallbackStartAt ?? null;

  return (
    <View style={styles.wrap} accessibilityLabel={`${label}: ${t.spoken}`}>
      {t.ended && t.endedLabel ? (
        <View style={[styles.endedPill, { backgroundColor: theme.tones.danger.bg }]}>
          <Icon name="warning" size="inline" color={theme.tones.danger.fg} />
          <Text style={[styles.endedText, { color: theme.tones.danger.fg }]}>{t.endedLabel}</Text>
        </View>
      ) : null}
      <View style={styles.timerRow}>
        <Text style={[styles.bigDigits, { color }]}>{t.display}</Text>
        <Text
          style={[
            styles.unit,
            { color: t.overrun ? theme.tones.danger.fg : theme.foregroundMuted },
          ]}
        >
          {t.overrun ? "over" : "left"}
        </Text>
        {t.tone !== "normal" ? <Icon name="warning" size={16} color={color} /> : null}
      </View>
      <TimerBar percent={t.percent} tone={t.tone} />
      <Text style={[styles.meta, { color: theme.foregroundSubtle }]}>
        {started ? `Started ${at(started)}` : "Start time not recorded"} · ends {at(endsAt)}
      </Text>
      {t.overrun ? (
        <Text style={[styles.meta, { color: theme.foregroundSubtle }]}>
          Past the booked end. Complete the session to free the station. No overtime is charged.
        </Text>
      ) : null}
    </View>
  );
}

export function ArrivalClock({
  label,
  startAt,
  nowMs,
  graceMinutes,
}: {
  label: string;
  startAt: string;
  nowMs: number;
  graceMinutes: number;
}) {
  const theme = useTheme();
  const t = arrivalTimer({ startAt, nowMs, graceMinutes });
  const color = useToneColor(t.tone);
  const late = t.kind === "late";

  return (
    <View style={styles.wrap} accessibilityLabel={`${label}: ${late ? "late by" : "starts in"} ${t.display}`}>
      <View style={styles.timerRow}>
        <Text style={[styles.arrivalLabel, { color }]}>{late ? "Late by" : "Starts in"}</Text>
        <Text style={[styles.midDigits, { color }]}>{t.display}</Text>
      </View>
      {late ? (
        <Text
          style={[
            styles.meta,
            { color: t.pastGrace ? theme.tones.danger.fg : theme.foregroundMuted },
            t.pastGrace && styles.bold,
          ]}
        >
          {t.pastGrace
            ? `Past the ${graceMinutes} min show-up grace by ${clock(-t.graceLeftSec)}. The station can be released.`
            : `Show-up grace ends in ${clock(t.graceLeftSec)} (${graceMinutes} min grace).`}
        </Text>
      ) : null}
    </View>
  );
}

export function IdleClock({ nextStartAt, nowMs }: { nextStartAt: string | null; nowMs: number }) {
  const theme = useTheme();
  const s = idleState({ nextStartAt, nowMs });
  const color =
    s.kind === "free"
      ? theme.foregroundMuted
      : s.tone === "amber"
        ? theme.tones.warning.fg
        : s.tone === "red"
          ? theme.tones.danger.fg
          : theme.foreground;

  return (
    <View style={styles.idleRow}>
      {s.tone === "amber" ? <Icon name="warning" size="inline" color={color} /> : null}
      <Text style={[styles.idleText, { color }, s.tone !== "normal" && styles.bold]}>
        {s.text}
        {s.kind === "free" ? "." : ""}
      </Text>
    </View>
  );
}

type Phase = "running" | "arrival" | "hold" | "idle" | "offline";
export function phaseOf(s: FloorStation): Phase {
  if (s.floorStatus === "offline") return "offline";
  if (s.floorStatus === "live" && s.currentBooking && s.sessionEndsAt) return "running";
  if (s.currentBooking && s.floorStatus === "hold") return "hold";
  if (s.currentBooking) return "arrival";
  return "idle";
}

export function StationTimer({
  s,
  nowMs,
  graceMinutes,
}: {
  s: FloorStation;
  nowMs: number | null;
  graceMinutes: number;
}) {
  const theme = useTheme();
  const phase = phaseOf(s);
  const cur = s.currentBooking;
  const up = s.upcomingBooking;
  if (nowMs === null) {
    return <Text style={[styles.idleText, { color: theme.foregroundSubtle }]}>Loading server time</Text>;
  }
  if (phase === "running" && cur && s.sessionEndsAt) {
    return (
      <SessionClock
        label={`${s.stationName} session`}
        startedAt={s.sessionStartedAt}
        fallbackStartAt={cur.currentStartAt}
        endsAt={s.sessionEndsAt}
        nowMs={nowMs}
      />
    );
  }
  if (phase === "arrival" && cur) {
    return (
      <ArrivalClock
        label={`${s.stationName} arrival`}
        startAt={cur.currentStartAt}
        nowMs={nowMs}
        graceMinutes={graceMinutes}
      />
    );
  }
  if (phase === "hold") {
    return <Text style={[styles.idleText, { color: theme.foregroundMuted }]}>Held, awaiting payment.</Text>;
  }
  if (phase === "idle") {
    return <IdleClock nextStartAt={up?.currentStartAt ?? null} nowMs={nowMs} />;
  }
  return <Text style={[styles.idleText, { color: theme.foregroundSubtle }]}>Offline.</Text>;
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  endedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.sm,
    alignSelf: "flex-start",
  },
  endedText: {
    fontSize: 12,
    fontWeight: "700",
  },
  timerRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
  },
  bigDigits: {
    fontSize: 34,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  midDigits: {
    fontSize: 22,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  arrivalLabel: {
    fontSize: 14,
    fontWeight: "600",
  },
  unit: {
    fontSize: 14,
    fontWeight: "600",
  },
  barTrack: {
    height: 7,
    borderRadius: radius.full,
    overflow: "hidden",
    width: "100%",
  },
  barFill: {
    height: "100%",
    borderRadius: radius.full,
  },
  meta: {
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ["tabular-nums"],
  },
  bold: {
    fontWeight: "700",
  },
  idleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  idleText: {
    fontSize: 14,
    fontVariant: ["tabular-nums"],
  },
});
