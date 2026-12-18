"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { buttonVariants } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Icon } from "@/design-system/icons";
import { SectionCard } from "@/components/ui/section-card";
import { StatTile } from "@/components/ui/stat-tile";
import { Label } from "@/components/ui/label";
import { EmptyState, ErrorState, ForbiddenState } from "@/components/ui/states";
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

import { StationStrip } from "./StationStrip";
import { revenueByMethod, topAttention } from "./overview-model";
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

  const split = revenueByMethod(report.data?.summary);
  const splitTotal = split.reduce((n, r) => n + r.minor, 0);
  const cases = topAttention(attention.data?.items ?? []);
  const needsAttention = attention.data?.items.length ?? 0;
  const upcoming = stations.filter((s) => s.currentBooking || s.upcomingBooking);

  return (
    <ScreenFrame
      path="/overview"
      actions={
        <>
          <div className="flex items-center gap-2">
            <Label htmlFor="ov-date" className="sr-only text-caption text-foreground-muted xl:not-sr-only">Business date</Label>
            <DatePicker id="ov-date" value={date} onChange={(v) => setF({ date: v })} />
          </div>
          <Link href="/bookings/new" className={buttonVariants({ variant: "secondary" })}>
            <Icon name="play" /> Start walk-in
          </Link>
          <Link href="/bookings/new" className={buttonVariants()}>
            <Icon name="calendarAdd" /> New booking
          </Link>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {failed ? <ErrorState error={failed} title={describeError(failed).title} onRetry={() => { void report.refetch(); void floor.refetch(); void attention.refetch(); void day.refetch(); void memberships.refetch(); void programs.refetch(); }} /> : null}
        <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Revenue" icon="payments" loading={report.isPending} value={revenue && isMoney(revenue) ? formatMoney(revenue) : "Not available"} hint={`Payments recorded on ${date}`} />
          <StatTile label="Occupancy now" icon="liveFloor" tone="info" loading={floor.isPending} value={occupancy === null ? "No stations" : `${occupancy}%`} hint={`${inSession.length} of ${inService.length} stations in session`} />
          <StatTile label="Bookings on this date" icon="bookings" tone="accent" loading={day.isPending} value={dayItems.length} hint={day.data?.nextCursor ? "First 100 shown" : undefined} />
          <Link href="/attention" aria-label="Open attention needed" className="rounded-[var(--cmp-card-radius)]">
            <StatTile label="Needs attention" icon="attention" tone={needsAttention > 0 ? "warning" : "success"} interactive className="h-full" loading={attention.isPending} value={needsAttention} hint={needsAttention > 0 ? "Open cases" : "Open cases, all clear"} />
          </Link>
        </section>

        <SectionCard
          icon="liveFloor"
          title="Live floor"
          description="Every station right now. Select one to open the Live Floor."
          actions={<Link href="/live-floor" className={buttonVariants({ variant: "ghost", size: "sm" })}><Icon name="open" /> Live Floor</Link>}
        >
          {floor.isPending ? <p role="status" className="text-body text-foreground-muted">Loading</p> : null}
          {floor.data ? <StationStrip stations={stations} at={floor.data.at} receivedAtMs={floor.dataUpdatedAt} /> : null}
        </SectionCard>

        <div className="grid gap-5 lg:grid-cols-5">
          <SectionCard
            className="lg:col-span-3"
            icon="attention"
            title="Needs attention"
            count={needsAttention}
            description="Oldest open cases first."
            actions={<Link href="/attention" className={buttonVariants({ variant: "ghost", size: "sm" })}><Icon name="open" /> All cases</Link>}
          >
            {attention.isPending ? <p role="status" className="text-body text-foreground-muted">Loading</p> : null}
            {attention.data && cases.length === 0 ? <EmptyState compact icon="success" title="All clear" description="No open cases need staff right now." /> : null}
            {cases.length > 0 ? (
              <ul aria-label="Attention preview" className="flex flex-col divide-y">
                {cases.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{c.customerName}{c.stationName ? ` at ${c.stationName}` : ""}</span>
                      <span className="truncate text-caption text-foreground-muted">{c.summary}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {c.bookingId ? <Link href={`/bookings/${c.bookingId}`} className={buttonVariants({ variant: "ghost", size: "sm" })}><Icon name="bookings" /> Open</Link> : null}
                      <Link href="/attention" className={buttonVariants({ variant: "secondary", size: "sm" })}><Icon name="complete" /> Resolve</Link>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </SectionCard>

          <SectionCard className="lg:col-span-2" icon="calendar" title="Live and upcoming" description="Current sessions and the next booking per station.">
            {floor.isPending ? <p role="status" className="text-body text-foreground-muted">Loading</p> : null}
            {floor.data && upcoming.length === 0 ? <EmptyState compact icon="liveFloor" title="Nothing live or upcoming" description="Stations are free right now." /> : null}
            <div className="flex flex-col gap-2">
              {upcoming.map((s) => {
                const b = s.currentBooking ?? s.upcomingBooking!;
                return (
                  <Link key={s.stationId} href={`/bookings/${b.id}`} className="flex items-center justify-between gap-2 rounded-lg border p-3 text-body hover:border-primary hover:bg-primary-subtle/40">
                    <span className="min-w-0">
                      <span className="font-medium">{s.stationName}</span>: {b.customerName}
                      <span className="block text-caption text-foreground-muted">{formatInstant(b.currentStartAt, venue.timezone, { timeStyle: "short" })} for {b.durationMinutes} min</span>
                    </span>
                    <StatusBadge kind="booking" value={b.state} />
                  </Link>
                );
              })}
            </div>
          </SectionCard>
        </div>

        <div className={split.length > 0 ? "grid gap-5 lg:grid-cols-2" : ""}>
          {split.length > 0 ? (
            <SectionCard icon="payments" title="Revenue by method" description={`Collected on ${date}`}>
              <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-full bg-surface-muted">
                {split.map((r, i) => (
                  <span key={r.method} style={{ width: `${(r.minor / splitTotal) * 100}%` }} className={i === 0 ? "bg-chart-1" : i === 1 ? "bg-chart-2" : "bg-chart-3"} />
                ))}
              </div>
              <ul className="mt-4 flex flex-col gap-2">
                {split.map((r, i) => (
                  <li key={r.method} className="flex items-center justify-between text-body">
                    <span className="inline-flex items-center gap-2 capitalize">
                      <span aria-hidden="true" className={`size-2.5 rounded-full ${i === 0 ? "bg-chart-1" : i === 1 ? "bg-chart-2" : "bg-chart-3"}`} />
                      {r.method === "upi" ? "UPI" : r.method}
                    </span>
                    <span className="font-medium tabular-nums">{formatMoney(r.money)} <span className="text-caption text-foreground-muted">({Math.round((r.minor / splitTotal) * 100)}%)</span></span>
                  </li>
                ))}
              </ul>
            </SectionCard>
          ) : null}
          <SectionCard icon="memberships" title="Memberships and loyalty">
            <div className="grid grid-cols-2 gap-4">
              <Link href="/memberships" className="rounded-lg border p-3 hover:border-primary hover:bg-primary-subtle/40">
                <p className="text-body text-foreground-muted">Active memberships</p>
                <p className="text-stat">{memberships.isPending ? "..." : activeMemberships.length}</p>
              </Link>
              <Link href="/loyalty" className="rounded-lg border p-3 hover:border-primary hover:bg-primary-subtle/40">
                <p className="text-body text-foreground-muted">Loyalty programs</p>
                <p className="text-stat">{programs.isPending ? "..." : (programs.data?.items ?? []).filter((p) => p.status === "active").length}</p>
              </Link>
            </div>
          </SectionCard>
        </div>
        <p className="text-caption text-foreground-muted">All figures come from the server for the selected business date and the current floor state.</p>
      </div>
    </ScreenFrame>
  );
}
