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
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { useServerClock } from "@/features/bookings/use-server-clock";
import { CompleteSessionDialog } from "@/features/sessions/CompleteSessionDialog";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney, formatTimer } from "@/lib/formatting";
import type { Booking, LiveFloor, SessionRecord } from "@/lib/api/schemas";
import { useBookings, useLiveFloor, useSessions } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";

type FloorStation = LiveFloor["stations"][number];
const ALL = "all";

/** Remaining reserved time text. Never shows an overtime charge; overrun is only informational. */
export function timerText(endsAt: string | null, nowMs: number): { text: string; overrun: boolean } | null {
  if (!endsAt) return null;
  const diff = Math.round((new Date(endsAt).getTime() - nowMs) / 1000);
  if (diff >= 0) return { text: `${formatTimer(diff)} left of reserved time`, overrun: false };
  return { text: `Reserved time ended ${formatTimer(-diff)} ago. No overtime is charged.`, overrun: true };
}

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

/** Two actions at a station: start a booked session (opens a picker) or book a new one (opens the booking page). A live station shows complete and open. */
function StationActions({ s, sessionFor, onComplete }: { s: FloorStation; sessionFor?: SessionRecord; onComplete: (s: SessionRecord) => void }) {
  const [picking, setPicking] = useState(false);
  const cur = s.currentBooking;
  if (cur) {
    return (
      <div className="flex flex-wrap gap-2">
        {cur.permittedActions.includes("complete_session") && sessionFor ? <Button icon="check" size="sm" onClick={() => onComplete(sessionFor)}>Complete session</Button> : null}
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

function StationCard({ s, nowMs, sessionFor, onComplete }: { s: FloorStation; nowMs: number | null; sessionFor?: SessionRecord; onComplete: (s: SessionRecord) => void }) {
  const venue = useVenue();
  const timer = nowMs === null ? null : timerText(s.sessionEndsAt, nowMs);
  const cur = s.currentBooking;
  const up = s.upcomingBooking;
  return (
    <Card className="flex flex-col gap-3 p-4" data-testid={`station-${s.stationId}`} aria-label={s.stationName} role="group">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-medium">{s.stationName}</h2>
          <p className="text-xs text-foreground-muted">{s.stationTypeName}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          <StatusBadge kind="floor" value={s.floorStatus} />
          {s.attention ? (
            <Link href="/attention">
              <Badge tone="danger">
                <Icon name="warning" className="h-3.5 w-3.5" /> Needs attention
              </Badge>
            </Link>
          ) : null}
        </div>
      </div>
      {cur ? (
        <div className="text-sm">
          <p className="font-medium">
            {cur.customerName}, {cur.gameName}
          </p>
          <p className="text-foreground-muted">{cur.players} players{cur.accessoryId ? ", 1 accessory" : ""}</p>
          {timer ? <p aria-live="off" className={timer.overrun ? "text-tone-warning-fg" : "tabular-nums"}>{timer.text}</p> : null}
          {s.billTotal ? <p>Bill: {formatMoney(s.billTotal)}</p> : null}
        </div>
      ) : null}
      {up ? (
        <p className="text-sm text-foreground-muted">
          Next: {up.customerName} at {formatInstant(up.currentStartAt, venue.timezone, { timeStyle: "short" })}
        </p>
      ) : null}
      {!cur && !up && s.floorStatus === "available" ? <p className="text-sm text-foreground-muted">Free now.</p> : null}
      <div className="mt-auto">
        <StationActions s={s} sessionFor={sessionFor} onComplete={onComplete} />
      </div>
    </Card>
  );
}

export function LiveFloorScreen() {
  const { can } = useSession();
  const venue = useVenue();
  const [f, setF, reset] = useUrlState({ status: ALL, view: "cards" });
  const [completing, setCompleting] = useState<SessionRecord | null>(null);
  const floor = useLiveFloor();
  const live = useSessions({ state: "live", limit: 100 });
  const nowMs = useServerClock(floor.data?.at, floor.dataUpdatedAt);
  const sessionByBooking = useMemo(() => new Map((live.data?.items ?? []).map((s) => [s.bookingId, s])), [live.data]);

  const stations = (floor.data?.stations ?? []).filter((s) => f.status === ALL || s.floorStatus === f.status);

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
            const t = nowMs === null ? null : timerText(s.sessionEndsAt, nowMs);
            const sess = s.currentBooking ? sessionByBooking.get(s.currentBooking.id) : undefined;
            return (
              <TableRow key={s.stationId}>
                <TableCell>{s.stationName}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge kind="floor" value={s.floorStatus} />
                    {s.attention ? <Badge tone="danger">Needs attention</Badge> : null}
                  </div>
                </TableCell>
                <TableCell>{s.currentBooking?.customerName ?? "None"}</TableCell>
                <TableCell className="tabular-nums">{t?.text ?? "None"}</TableCell>
                <TableCell>{s.upcomingBooking ? `${s.upcomingBooking.customerName} at ${formatInstant(s.upcomingBooking.currentStartAt, venue.timezone, { timeStyle: "short" })}` : "None"}</TableCell>
                <TableCell>
                  <StationActions s={s} sessionFor={sess} onComplete={setCompleting} />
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
          <StationCard key={s.stationId} s={s} nowMs={nowMs} sessionFor={s.currentBooking ? sessionByBooking.get(s.currentBooking.id) : undefined} onComplete={setCompleting} />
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
            <Label htmlFor="fl-view">View</Label>
            <Select id="fl-view" value={f.view} onValueChange={(v) => setF({ view: v })} options={[{ value: "cards", label: "Cards" }, { value: "list", label: "List" }]} />
          </div>
        </FilterBar>
        <p className="text-xs text-foreground-muted">
          Timers use server time and refresh every 30 seconds.{floor.data ? ` Last server time ${formatInstant(floor.data.at, venue.timezone, { timeStyle: "medium" })}.` : ""}
        </p>
        {body}
      </div>
      {completing ? <CompleteSessionDialog session={completing} open onOpenChange={(o) => !o && setCompleting(null)} /> : null}
    </ScreenFrame>
  );
}
