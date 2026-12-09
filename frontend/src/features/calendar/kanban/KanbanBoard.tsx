"use client";

import Link from "next/link";
import { useMemo } from "react";
import { Card } from "@/components/ui/card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { BookingStatusBadges } from "@/features/bookings/BookingStatusBadges";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { STATUS_MAP } from "@/design-system/patterns/status";
import { addDays, isoToZonedDate, zonedDateStartIso } from "@/features/bookings/time";
import { startOfWeek } from "../range";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoneyOrNone } from "@/lib/formatting";
import type { Booking } from "@/lib/api/schemas";
import { useBookings } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";

export type KanbanGroup = "today" | "week" | "upcoming";

/** Today / rest of this week (Mon-Sun) / later. Earlier bookings are not on the board. */
export function groupOf(startIso: string, todayDate: string, timezone: string): KanbanGroup | null {
  const d = isoToZonedDate(startIso, timezone);
  if (d < todayDate) return null;
  if (d === todayDate) return "today";
  if (d <= addDays(startOfWeek(todayDate), 6)) return "week";
  return "upcoming";
}

const GROUPS: { value: KanbanGroup; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "upcoming", label: "Upcoming" },
];

function Item({ b }: { b: Booking }) {
  const venue = useVenue();
  return (
    <li>
      <Card className="flex flex-col gap-1 p-3 text-sm">
        <Link href={`/bookings/${b.id}`} className="font-medium text-primary-text underline-offset-2 hover:underline">
          {b.customerName}
        </Link>
        <span>{b.stationName}, {b.gameName}</span>
        <span className="text-xs text-foreground-muted">
          {formatInstant(b.currentStartAt, venue.timezone)} for {b.durationMinutes} min, {formatMoneyOrNone(b.total)}
        </span>
        <BookingStatusBadges booking={b} />
      </Card>
    </li>
  );
}

export function KanbanBoard({ stationFilter }: { stationFilter?: string }) {
  const venue = useVenue();
  const [f, setF] = useUrlState({ board: "time" });
  const today = isoToZonedDate(new Date().toISOString(), venue.timezone);
  const params = useMemo(
    () => ({ from: zonedDateStartIso(today, venue.timezone), to: zonedDateStartIso(addDays(today, 90), venue.timezone), limit: 100, stationId: stationFilter }),
    [today, venue.timezone, stationFilter],
  );
  const q = useBookings(params);
  const items = q.data?.items ?? [];

  let body;
  if (q.isPending) body = <LoadingState label="Loading board" />;
  else if (q.error) body = <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  else if (items.length === 0) body = <EmptyState icon="bookings" title="No bookings on the board" description="Bookings from today onward appear here." />;
  else if (f.board === "status")
    body = (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" data-board="status">
        {Object.entries(STATUS_MAP.booking).map(([state, d]) => {
          const col = items.filter((b) => b.state === state);
          return (
            <section key={state} aria-label={d.label} className="flex flex-col gap-2 rounded-lg border bg-surface-muted p-3">
              <h3 className="text-sm font-semibold">
                {d.label} ({col.length})
              </h3>
              <ul className="flex flex-col gap-2">{col.map((b) => <Item key={b.id} b={b} />)}</ul>
              {col.length === 0 ? <p className="text-xs text-foreground-muted">None</p> : null}
            </section>
          );
        })}
      </div>
    );
  else
    body = (
      <div className="grid gap-4 md:grid-cols-3" data-board="time">
        {GROUPS.map((g) => {
          const col = items.filter((b) => groupOf(b.currentStartAt, today, venue.timezone) === g.value);
          return (
            <section key={g.value} aria-label={g.label} className="flex flex-col gap-2 rounded-lg border bg-surface-muted p-3">
              <h3 className="text-sm font-semibold">
                {g.label} ({col.length})
              </h3>
              <ul className="flex flex-col gap-2">{col.map((b) => <Item key={b.id} b={b} />)}</ul>
              {col.length === 0 ? <p className="text-xs text-foreground-muted">None</p> : null}
            </section>
          );
        })}
      </div>
    );

  return (
    <div className="flex flex-col gap-3">
      <Tabs value={f.board} onValueChange={(v) => setF({ board: v })} className="flex flex-col gap-3">
        <TabsList aria-label="Board grouping">
          <TabsTrigger value="time">By time</TabsTrigger>
          <TabsTrigger value="status">By status</TabsTrigger>
        </TabsList>
        <TabsContent value={f.board}>{body}</TabsContent>
      </Tabs>
      {q.data?.nextCursor ? <p className="text-xs text-foreground-muted">Showing the first 100 bookings. Use the Bookings list for the rest.</p> : null}
    </div>
  );
}
