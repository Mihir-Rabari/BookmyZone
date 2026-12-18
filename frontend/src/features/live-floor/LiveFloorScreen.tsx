"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FilterBar } from "@/components/ui/filter-bar";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Icon } from "@/design-system/icons";
import { CheckInDialog } from "@/features/bookings/BookingActions";
import { BookingActions } from "@/features/bookings/actions";
import { UnpaidBadge } from "@/features/bookings/UnpaidBadge";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import type { Booking, LiveFloor, SessionRecord } from "@/lib/api/schemas";
import { useBookings, useLiveFloor, useSessions } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { ArrivalClock, IdleClock, SessionClock } from "./FloorTimers";
import { AMBER_SECONDS, endingSoonestKey } from "./timers";
import { useFloorClock } from "./use-floor-clock";

type FloorStation = LiveFloor["stations"][number];
const ALL = "all";

/** Booked sessions for one station; the admin picks one and starts it (checks the customer in). */
function StartSessionDialog({ s, open, onOpenChange }: { s: FloorStation; open: boolean; onOpenChange: (o: boolean) => void }) {
  const venue = useVenue();
  const list = useBookings({ stationId: s.stationId, state: "confirmed", limit: 20 });
  const [starting, setStarting] = useState<Booking | null>(null);
  const [openedAt] = useState(() => Date.now());
  const items = (list.data?.items ?? []).filter((b) => new Date(b.currentEndAt).getTime() > openedAt).sort((x, y) => x.currentStartAt.localeCompare(y.currentStartAt));
  return (
    <>
      <Dialog open={open && !starting} onOpenChange={onOpenChange}>
        <DialogContent title={`Start a session on ${s.stationName}`} description="Pick a booked session to check the customer in and start it.">
          {list.isPending ? <LoadingState label="Loading booked sessions" rows={2} /> : list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : items.length === 0 ? (
            <p className="text-sm text-foreground-muted">No booked sessions for this station. Use Book a session to add one.</p>
          ) : (
            <ul className="flex flex-col gap-2" aria-label="Booked sessions">
              {items.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 rounded-md border p-3">
                  <div className="text-sm">
                    <p className="font-medium">{b.customerName}</p>
                    <p className="text-foreground-muted">
                      {formatInstant(b.currentStartAt, venue.timezone, { timeStyle: "short" })} to {formatInstant(b.currentEndAt, venue.timezone, { timeStyle: "short" })}
                      {b.gameName ? `, ${b.gameName}` : ""}
                    </p>
                  </div>
                  <Button icon="play" size="sm" disabled={!b.permittedActions.includes("check_in")} onClick={() => setStarting(b)}>
                    Start
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button icon="close" variant="secondary" onClick={() => onOpenChange(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {starting ? <CheckInDialog booking={starting} open onOpenChange={(o) => { if (!o) { setStarting(null); onOpenChange(false); } }} /> : null}
    </>
  );
}


/** What the server says is happening at a station, in the one place every view reads it from. */
type Phase = "running" | "arrival" | "hold" | "idle" | "offline";
export function phaseOf(s: FloorStation): Phase {
  if (s.floorStatus === "offline") return "offline";
  if (s.floorStatus === "live" && s.currentBooking && s.sessionEndsAt) return "running";
  if (s.currentBooking && s.floorStatus === "hold") return "hold";
  if (s.currentBooking) return "arrival";
  return "idle";
}

/**
 * The timer block of a station, the same in the card and the list view: a countdown for a running session, a
 * starts-in / late-by timer for a booked customer who has not arrived, or the time until the next booking.
 */
export function StationTimer({ s, nowMs, graceMinutes, layout }: { s: FloorStation; nowMs: number | null; graceMinutes: number; layout: "card" | "row" }) {
  const phase = phaseOf(s);
  const cur = s.currentBooking;
  const up = s.upcomingBooking;
  if (nowMs === null) return <p className="text-sm text-foreground-muted">Loading server time</p>;
  if (phase === "running" && cur && s.sessionEndsAt) {
    return <SessionClock label={`${s.stationName} session`} startedAt={s.sessionStartedAt} fallbackStartAt={cur.currentStartAt} endsAt={s.sessionEndsAt} nowMs={nowMs} customerName={cur.customerName} layout={layout} />;
  }
  if (phase === "arrival" && cur) return <ArrivalClock label={`${s.stationName} arrival`} startAt={cur.currentStartAt} nowMs={nowMs} graceMinutes={graceMinutes} />;
  if (phase === "hold") return <p className="text-sm text-foreground-muted">Held, awaiting payment.</p>;
  if (phase === "idle") return <IdleClock nextStartAt={up?.currentStartAt ?? null} nowMs={nowMs} />;
  return <p className="text-sm text-foreground-muted">Offline.</p>;
}

/** Actions at a station. A station with a booking uses the shared booking action registry; an empty one starts or books a session. */
function StationActions({ s, sessionFor }: { s: FloorStation; sessionFor?: SessionRecord }) {
  const [picking, setPicking] = useState(false);
  const cur = s.currentBooking;
  if (cur) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <BookingActions booking={cur} session={sessionFor} only={["complete_session", "extend_session", "change_game", "end_early", "add_bar_order", "collect_payment", "check_in", "adjust_arrival"]} />
        <Link href={`/bookings/${cur.id}`} className={buttonVariants({ variant: "ghost", size: "sm" })}><Icon name="bookings" /> Open booking</Link>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button icon="play" size="sm" onClick={() => setPicking(true)}>Start session</Button>
      <Link href={`/bookings/new?station=${encodeURIComponent(s.stationId)}`} className={buttonVariants({ variant: "secondary", size: "sm" })}><Icon name="calendar" /> Book a session</Link>
      {picking ? <StartSessionDialog s={s} open onOpenChange={(o) => !o && setPicking(false)} /> : null}
    </div>
  );
}

const CARD_TONE: Record<string, string> = {
  amber: "border-tone-warning-border",
  red: "border-tone-danger-border",
};

function StationCard({ s, nowMs, graceMinutes, sessionFor }: { s: FloorStation; nowMs: number | null; graceMinutes: number; sessionFor?: SessionRecord }) {
  const venue = useVenue();
  const cur = s.currentBooking;
  const up = s.upcomingBooking;
  const phase = phaseOf(s);
  const tone = nowMs !== null && phase === "running" && s.sessionEndsAt ? urgency(s.sessionEndsAt, nowMs) : null;
  return (
    <Card className={cn("flex flex-col gap-3 p-4", tone && CARD_TONE[tone])} data-testid={`station-${s.stationId}`} aria-label={s.stationName} role="group">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-medium">{s.stationName}</h2>
          <p className="text-xs text-foreground-muted">{s.stationTypeName}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          <StatusBadge kind="floor" value={s.floorStatus} />
          {s.floorStatus === "live" ? <UnpaidBadge due={cur?.due} /> : null}
          {s.attention ? (
            <Link href="/attention">
              <Badge tone="danger">
                <Icon name="warning" className="h-3.5 w-3.5" /> Needs attention
              </Badge>
            </Link>
          ) : null}
        </div>
      </div>
      <StationTimer s={s} nowMs={nowMs} graceMinutes={graceMinutes} layout="card" />
      {cur ? (
        <div className="text-sm">
          <p className="font-medium">
            {cur.customerName}{cur.gameName ? `, ${cur.gameName}` : ""}
          </p>
          <p className="text-foreground-muted">{cur.players} players{cur.accessoryId ? ", 1 accessory" : ""}</p>
          {s.billTotal ? <p>Bill: {formatMoney(s.billTotal)}</p> : null}
        </div>
      ) : null}
      {up ? (
        <p className="text-sm text-foreground-muted">
          Next: {up.customerName} at {formatInstant(up.currentStartAt, venue.timezone, { timeStyle: "short" })}
        </p>
      ) : null}
      <div className="mt-auto">
        <StationActions s={s} sessionFor={sessionFor} />
      </div>
    </Card>
  );
}

/** "red" in the last 5 minutes or overrunning, "amber" in the last 10. */
function urgency(endsAt: string, nowMs: number): "amber" | "red" | null {
  const left = Math.floor((new Date(endsAt).getTime() - nowMs) / 1000);
  if (left <= 300) return "red";
  if (left <= AMBER_SECONDS) return "amber";
  return null;
}

/** Compact summary of the whole floor: sessions live, ending within 10 minutes, overrunning, free now. */
export function FloorSummary({ stations, nowMs }: { stations: FloorStation[]; nowMs: number | null }) {
  const running = stations.filter((s) => phaseOf(s) === "running");
  const left = (s: FloorStation) => (nowMs === null || !s.sessionEndsAt ? null : Math.floor((new Date(s.sessionEndsAt).getTime() - nowMs) / 1000));
  const overrunning = running.filter((s) => (left(s) ?? 0) < 0).length;
  const ending = running.filter((s) => { const l = left(s); return l !== null && l >= 0 && l <= AMBER_SECONDS; }).length;
  const free = stations.filter((s) => s.floorStatus === "available" && !s.currentBooking).length;
  const items: { label: string; value: number; tone?: "warning" | "danger" }[] = [
    { label: "Sessions live", value: running.length },
    { label: "Ending in 10 min", value: ending, tone: ending > 0 ? "warning" : undefined },
    { label: "Overrunning", value: overrunning, tone: overrunning > 0 ? "danger" : undefined },
    { label: "Free now", value: free },
  ];
  return (
    <ul aria-label="Floor summary" className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="floor-summary">
      {items.map((i) => (
        <li
          key={i.label}
          className={cn(
            "flex items-baseline justify-between gap-2 rounded-md border bg-surface px-3 py-2",
            i.tone === "warning" && "border-tone-warning-border bg-tone-warning-bg text-tone-warning-fg",
            i.tone === "danger" && "border-tone-danger-border bg-tone-danger-bg text-tone-danger-fg",
          )}
        >
          <span className="text-xs font-medium">{i.label}</span>
          <span className="text-xl font-semibold tabular-nums">{i.value}</span>
        </li>
      ))}
    </ul>
  );
}

export function LiveFloorScreen() {
  const { can } = useSession();
  const venue = useVenue();
  const [f, setF, reset] = useUrlState({ status: ALL, view: "cards", sort: "station" });
  const floor = useLiveFloor();
  const live = useSessions({ state: "live", limit: 100 });
  // One shared 1 s ticker for the whole page; the offset to server time is worked out once per fetch.
  const nowMs = useFloorClock(floor.data?.at, floor.dataUpdatedAt);
  const graceMinutes = floor.data?.showupGraceMinutes ?? 10;
  const sessionByBooking = useMemo(() => new Map((live.data?.items ?? []).map((s) => [s.bookingId, s])), [live.data]);

  const filtered = (floor.data?.stations ?? []).filter((s) => f.status === ALL || s.floorStatus === f.status);
  const stations =
    f.sort === "ending"
      ? [...filtered].sort((a, b) => {
          const [ga, ta] = endingSoonestKey(a);
          const [gb, tb] = endingSoonestKey(b);
          return ga - gb || ta - tb || a.stationName.localeCompare(b.stationName);
        })
      : filtered;

  let body;
  if (!can("operations.manage")) body = <ForbiddenState />;
  else if (floor.isPending) body = <LoadingState label="Loading live floor" rows={6} />;
  else if (floor.error) body = <ErrorState error={floor.error} onRetry={() => void floor.refetch()} />;
  else if (floor.data.stations.length === 0) body = <EmptyState icon="stations" title="No stations configured" description="Add stations to see the floor." action={<Link href="/stations" className={buttonVariants({ variant: "secondary" })}><Icon name="stations" /> Go to Stations</Link>} />;
  else if (stations.length === 0) body = <EmptyState icon="filter" title="No stations with this status" description="Change the status filter." />;
  else if (f.view === "list")
    body = (
      <Table aria-label="Stations">
        <TableHeader>
          <TableRow>
            <TableHead>Station</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Customer</TableHead>
            <TableHead>Timer</TableHead>
            <TableHead>Next</TableHead>
            <TableHead>Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {stations.map((s) => {
            const sess = s.currentBooking ? sessionByBooking.get(s.currentBooking.id) : undefined;
            return (
              <TableRow key={s.stationId}>
                <TableCell>{s.stationName}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge kind="floor" value={s.floorStatus} />
                    {s.floorStatus === "live" ? <UnpaidBadge due={s.currentBooking?.due} /> : null}
                    {s.attention ? <Badge tone="danger">Needs attention</Badge> : null}
                  </div>
                </TableCell>
                <TableCell>{s.currentBooking?.customerName ?? "None"}</TableCell>
                <TableCell>
                  <StationTimer s={s} nowMs={nowMs} graceMinutes={graceMinutes} layout="row" />
                </TableCell>
                <TableCell>{s.upcomingBooking ? `${s.upcomingBooking.customerName} at ${formatInstant(s.upcomingBooking.currentStartAt, venue.timezone, { timeStyle: "short" })}` : "None"}</TableCell>
                <TableCell>
                  <StationActions s={s} sessionFor={sess} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    );
  else
    body = (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {stations.map((s) => (
          <StationCard key={s.stationId} s={s} nowMs={nowMs} graceMinutes={graceMinutes} sessionFor={s.currentBooking ? sessionByBooking.get(s.currentBooking.id) : undefined} />
        ))}
      </div>
    );

  return (
    <ScreenFrame
      path="/live-floor"
      actions={
        <>
          <Button icon="refresh" variant="secondary" onClick={() => { void floor.refetch(); void live.refetch(); }} loading={floor.isFetching && !floor.isPending}>
            Refresh
          </Button>
          <Link href="/bookings/new" className={buttonVariants()}>
            <Icon name="add" /> New booking
          </Link>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {can("operations.manage") && floor.data ? <FloorSummary stations={floor.data.stations} nowMs={nowMs} /> : null}
        <FilterBar onReset={reset}>
          <div className="flex min-w-40 flex-col gap-1.5">
            <Label htmlFor="fl-status">Station status</Label>
            <Select
              id="fl-status"
              value={f.status}
              onValueChange={(v) => setF({ status: v })}
              options={[{ value: ALL, label: "All statuses" }, { value: "available", label: "Available" }, { value: "hold", label: "On hold" }, { value: "booked", label: "Booked" }, { value: "live", label: "In session" }, { value: "offline", label: "Offline" }]}
            />
          </div>
          <div className="flex min-w-40 flex-col gap-1.5">
            <Label htmlFor="fl-sort">Sort by</Label>
            <Select id="fl-sort" value={f.sort} onValueChange={(v) => setF({ sort: v })} options={[{ value: "station", label: "Station order" }, { value: "ending", label: "Ending soonest" }]} />
          </div>
          <div className="flex min-w-40 flex-col gap-1.5">
            <Label htmlFor="fl-view">View</Label>
            <Select id="fl-view" value={f.view} onValueChange={(v) => setF({ view: v })} options={[{ value: "cards", label: "Cards" }, { value: "list", label: "List" }]} />
          </div>
        </FilterBar>
        <p className="text-xs text-foreground-muted">
          Timers use server time and refresh every 30 seconds.{floor.data ? ` Last server time ${formatInstant(floor.data.at, venue.timezone, { timeStyle: "medium" })}.` : ""}
        </p>
        {body}
      </div>
    </ScreenFrame>
  );
}
