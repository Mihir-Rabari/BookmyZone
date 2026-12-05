"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { FilterBar } from "@/components/ui/filter-bar";
import { Label } from "@/components/ui/label";
import { EmptyState, ErrorState, ForbiddenState } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { isoToZonedDate, zonedDateStartIso, addDays } from "@/features/bookings/time";
import { useSession, useVenue, useVenueId } from "@/lib/auth/session";
import { describeError } from "@/lib/api";
import { formatInstant, formatMoney } from "@/lib/formatting";
import type { Money } from "@/lib/api/schemas";
import { queryKeys } from "@/lib/query/keys";
import { useApi, useAttentionCases, useBookings, useLiveFloor, useReport, useResourceList } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";

const isMoney = (v: unknown): v is Money => typeof v === "object" && v !== null && "amountMinor" in v;

export function OverviewScreen() {
  const venue = useVenue();
  const venueId = useVenueId();
  const api = useApi();
  const { can } = useSession();
  const today = isoToZonedDate(new Date().toISOString(), venue.timezone);
  const [f, setF] = useUrlState({ date: today });
  const date = f.date || today;

  const report = useReport({ from: date, to: date, type: "revenue" });
  const floor = useLiveFloor();
  const attention = useAttentionCases({ state: "open", limit: 100 });
  const day = useBookings({
    from: zonedDateStartIso(date, venue.timezone),
    to: zonedDateStartIso(addDays(date, 1), venue.timezone),
    limit: 100,
  });
  const memberships = useQuery({ queryKey: queryKeys.venue(venueId).memberships.list({ limit: 100 }), queryFn: ({ signal }) => api.memberships.list(venueId, { limit: 100 }, { signal }) });
  const programs = useResourceList("loyalty-programs", { limit: 100 });

  if (!can("operations.manage")) {
    return (
      <ScreenFrame path="/overview">
        <ForbiddenState />
      </ScreenFrame>
    );
  }

  const stations = floor.data?.stations ?? [];
  const inService = stations.filter((s) => s.floorStatus !== "offline");
  const inSession = stations.filter((s) => s.floorStatus === "live");
  const occupancy = inService.length ? Math.round((inSession.length / inService.length) * 100) : null;
  const revenue = report.data?.summary.totalRevenue;
  const dayItems = day.data?.items ?? [];
  const activeMemberships = (memberships.data?.items ?? []).filter((m) => m.status === "active");
  const failed = [report, floor, attention, day, memberships, programs].find((q) => q.error)?.error;

  return (
    <ScreenFrame path="/overview">
      <div className="flex flex-col gap-4">
        <FilterBar>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ov-date">Business date</Label>
            <DatePicker id="ov-date" value={date} onChange={(v) => setF({ date: v })} />
          </div>
        </FilterBar>
        {failed ? <ErrorState error={failed} title={describeError(failed).title} onRetry={() => { void report.refetch(); void floor.refetch(); void attention.refetch(); void day.refetch(); void memberships.refetch(); void programs.refetch(); }} /> : null}
        <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Revenue" icon="payments" loading={report.isPending} value={revenue && isMoney(revenue) ? formatMoney(revenue) : "Not available"} hint={`Payments recorded on ${date}`} />
          <StatCard label="Occupancy now" icon="liveFloor" loading={floor.isPending} value={occupancy === null ? "No stations" : `${occupancy}%`} hint={`${inSession.length} of ${inService.length} stations in session`} />
          <StatCard label="Bookings on this date" icon="bookings" loading={day.isPending} value={dayItems.length} hint={day.data?.nextCursor ? "First 100 shown" : undefined} />
          <Link href="/attention" aria-label="Open attention needed">
            <StatCard label="Needs attention" icon="attention" loading={attention.isPending} value={attention.data?.items.length ?? 0} hint="Open cases" />
          </Link>
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Live and upcoming</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {floor.isPending ? <p role="status">Loading</p> : null}
              {floor.data && stations.every((s) => !s.currentBooking && !s.upcomingBooking) ? (
                <EmptyState icon="liveFloor" title="Nothing live or upcoming" description="Stations are free right now." />
              ) : null}
              {stations
                .filter((s) => s.currentBooking || s.upcomingBooking)
                .map((s) => {
                  const b = s.currentBooking ?? s.upcomingBooking!;
                  return (
                    <Link key={s.stationId} href={`/bookings/${b.id}`} className="flex items-center justify-between gap-2 rounded-md border p-3 text-sm hover:bg-surface-muted">
                      <span>
                        <span className="font-medium">{s.stationName}</span>: {b.customerName}
                        <span className="block text-xs text-foreground-muted">{formatInstant(b.currentStartAt, venue.timezone, { timeStyle: "short" })} for {b.durationMinutes} min</span>
                      </span>
                      <StatusBadge kind="booking" value={b.state} />
                    </Link>
                  );
                })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Memberships and loyalty</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-4">
              <Link href="/memberships" className="rounded-md border p-3 hover:bg-surface-muted">
                <p className="text-sm text-foreground-muted">Active memberships</p>
                <p className="text-2xl font-semibold tabular-nums">{memberships.isPending ? "..." : activeMemberships.length}</p>
              </Link>
              <Link href="/loyalty" className="rounded-md border p-3 hover:bg-surface-muted">
                <p className="text-sm text-foreground-muted">Loyalty programs</p>
                <p className="text-2xl font-semibold tabular-nums">{programs.isPending ? "..." : (programs.data?.items ?? []).filter((p) => p.status === "active").length}</p>
              </Link>
            </CardContent>
          </Card>
        </div>
        <p className="text-xs text-foreground-muted">All figures come from the server for the selected business date and the current floor state.</p>
      </div>
    </ScreenFrame>
  );
}
