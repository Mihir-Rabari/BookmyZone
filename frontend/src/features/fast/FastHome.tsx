"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants, Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Icon, stationTypeIcon } from "@/design-system/icons";
import { NewOrderDialog } from "@/features/bar/BarDialogs";
import { BookingActions } from "@/features/bookings/actions";
import { QuickStart, canQuickStart } from "./QuickStart";
import { UnpaidBadge } from "@/features/bookings/UnpaidBadge";
import { StationTimer } from "@/features/live-floor/LiveFloorScreen";
import { useFloorClock } from "@/features/live-floor/use-floor-clock";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { useAttentionCases, useLiveFloor, useSessions } from "@/lib/query/hooks";
import { useVenue } from "@/lib/auth/session";
import type { LiveFloor } from "@/lib/api/schemas";
import { cn } from "@/lib/utils";

type FloorStation = LiveFloor["stations"][number];

/** Actions staff need on a running or arriving session, from the shared booking action registry. */
const SESSION_ACTIONS = ["check_in", "adjust_arrival", "complete_session", "extend_session", "end_early", "add_bar_order", "change_game", "collect_payment"] as const;

function Stat({ label, value, tone }: { label: string; value: number; tone?: "danger" }) {
  return (
    <div className="flex flex-1 flex-col rounded-xl border bg-surface px-3 py-2.5">
      <span className="text-caption text-foreground-muted">{label}</span>
      <span className={cn("text-stat", tone === "danger" && value > 0 && "text-tone-danger-fg")}>{value}</span>
    </div>
  );
}

function StationCard({ s, nowMs, graceMinutes, sessionFor }: { s: FloorStation; nowMs: number | null; graceMinutes: number; sessionFor?: Parameters<typeof BookingActions>[0]["session"] }) {
  const venue = useVenue();
  const cur = s.currentBooking;
  const up = s.upcomingBooking;
  return (
    <li className={cn("flex flex-col gap-3 rounded-2xl border bg-surface p-4", s.floorStatus === "live" && "border-primary/35")} data-testid={`fast-station-${s.stationId}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-foreground-muted">
            <Icon name={stationTypeIcon(s.stationTypeName)} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-body font-semibold">{s.stationName}</h2>
            <p className="truncate text-caption text-foreground-muted">{s.stationTypeName}</p>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          <StatusBadge kind="floor" value={s.floorStatus} />
          {s.floorStatus === "live" ? <UnpaidBadge due={cur?.due} /> : null}
          {s.attention ? <Badge tone="danger"><Icon name="warning" size="inline" /> Attention</Badge> : null}
        </div>
      </div>

      <StationTimer s={s} nowMs={nowMs} graceMinutes={graceMinutes} layout="card" />

      {cur ? (
        <p className="text-body">
          <span className="font-medium">{cur.customerName}</span>
          <span className="text-foreground-muted">{cur.gameName ? `, ${cur.gameName}` : ""}, {cur.players} {cur.players === 1 ? "player" : "players"}</span>
          {s.billTotal ? <span className="block text-foreground-muted">Bill {formatMoney(s.billTotal)}</span> : null}
        </p>
      ) : null}
      {up ? <p className="text-caption text-foreground-muted">Next: {up.customerName} at {formatInstant(up.currentStartAt, venue.timezone, { timeStyle: "short" })}</p> : null}

      {cur ? (
        <>
          {canQuickStart(cur) ? <QuickStart booking={cur} /> : null}
          <BookingActions booking={cur} session={sessionFor} size="md" grid only={SESSION_ACTIONS} exclude={["check_in"]} />
        </>
      ) : s.floorStatus !== "offline" ? (
        <div className="flex flex-col gap-2">
          {up && canQuickStart(up) ? <QuickStart booking={up} label={`Start ${up.customerName.split(" ")[0]} now`} /> : null}
          <Link href={`/fast/new?station=${encodeURIComponent(s.stationId)}`} className={buttonVariants({ size: "lg" })}>
          <Icon name="play" /> Start walk-in
          </Link>
        </div>
      ) : null}
    </li>
  );
}

export function FastHome() {
  const floor = useLiveFloor();
  const live = useSessions({ state: "live", limit: 100 });
  const attention = useAttentionCases({ state: "open", limit: 100 });
  const [ordering, setOrdering] = useState(false);
  const nowMs = useFloorClock(floor.data?.at, floor.dataUpdatedAt);
  const graceMinutes = floor.data?.showupGraceMinutes ?? 10;
  const sessionByBooking = useMemo(() => new Map((live.data?.items ?? []).map((x) => [x.bookingId, x])), [live.data]);
  const stations = useMemo(() => {
    // Running sessions first (soonest to end on top), then arrivals, then free, then offline.
    const rank = (s: FloorStation) => (s.floorStatus === "live" ? 0 : s.currentBooking ? 1 : s.floorStatus === "offline" ? 3 : 2);
    return [...(floor.data?.stations ?? [])].sort((a, b) => rank(a) - rank(b) || (a.sessionEndsAt ?? "9").localeCompare(b.sessionEndsAt ?? "9") || a.stationName.localeCompare(b.stationName));
  }, [floor.data]);
  const count = (k: string) => stations.filter((s) => s.floorStatus === k).length;

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Link href="/fast/new" className={buttonVariants({ size: "lg", className: "h-14 text-base" })}>
          <Icon name="play" /> Walk-in
        </Link>
        <Button icon="bar" size="lg" variant="secondary" className="h-14 text-base" onClick={() => setOrdering(true)}>
          Bar order
        </Button>
      </div>

      <div className="flex gap-2">
        <Stat label="Live" value={count("live")} />
        <Stat label="Free" value={stations.filter((s) => s.floorStatus === "available").length} />
        <Link href="/fast/attention" className="flex flex-1"><Stat label="Attention" value={attention.data?.items.length ?? 0} tone="danger" /></Link>
      </div>

      {floor.isPending ? (
        <LoadingState label="Loading stations" rows={3} />
      ) : floor.error ? (
        <ErrorState error={floor.error} onRetry={() => void floor.refetch()} />
      ) : stations.length === 0 ? (
        <EmptyState icon="stations" title="No stations yet" description="Add stations in the full admin to see them here." />
      ) : (
        <ul aria-label="Stations" className="flex flex-col gap-3">
          {stations.map((s) => (
            <StationCard key={s.stationId} s={s} nowMs={nowMs} graceMinutes={graceMinutes} sessionFor={s.currentBooking ? sessionByBooking.get(s.currentBooking.id) : undefined} />
          ))}
        </ul>
      )}
      {ordering ? <NewOrderDialog onClose={() => setOrdering(false)} /> : null}
    </>
  );
}
