"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { FilterBar } from "@/components/ui/filter-bar";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isoToZonedDate } from "@/features/bookings/time";
import { useSession, useVenue } from "@/lib/auth/session";
import { CALENDAR_EVENT_TYPES } from "@/lib/api/schemas";
import { useCalendarEvents, useResourceList } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { CalendarGrid } from "./CalendarGrid";
import { EventPanel } from "./EventPanel";
import { EVENT_LABEL } from "./event-style";
import { resolveRange, stepAnchor, type RangeKind } from "./range";

const KanbanBoard = dynamic(() => import("./kanban/KanbanBoard").then((m) => m.KanbanBoard), { loading: () => <LoadingState label="Loading board" /> });
const GanttChart = dynamic(() => import("./gantt/GanttChart").then((m) => m.GanttChart), { loading: () => <LoadingState label="Loading timeline" /> });

const ALL = "all";
const RANGES: { value: RangeKind; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "custom", label: "Custom" },
];

export function CalendarScreen() {
  const venue = useVenue();
  const { can } = useSession();
  const today = isoToZonedDate(new Date().toISOString(), venue.timezone);
  const [f, setF, reset] = useUrlState({ view: "calendar", range: "week", date: today, from: "", to: "", hide: "", station: ALL, status: ALL, event: "", zoom: "6" });
  // Gantt shows one day; a multi-day range falls back to the anchor date.
  const kind: RangeKind = f.view === "gantt" ? "day" : (RANGES.some((r) => r.value === f.range) ? (f.range as RangeKind) : "week");
  const range = useMemo(() => resolveRange(kind, f.date || today, venue.timezone, { from: f.from, to: f.to }), [kind, f.date, f.from, f.to, today, venue.timezone]);
  const hidden = useMemo(() => new Set(f.hide.split(",").filter(Boolean)), [f.hide]);
  const types = CALENDAR_EVENT_TYPES.filter((t) => !hidden.has(t));

  const stations = useResourceList("stations", { limit: 100 });
  const events = useCalendarEvents({
    from: range.from,
    to: range.to,
    types: types.length === CALENDAR_EVENT_TYPES.length ? undefined : [...types],
    stationIds: f.station === ALL ? undefined : [f.station],
  });
  const all = events.data ?? [];
  const statuses = [...new Set(all.map((e) => e.status))].sort();
  const shown = all.filter((e) => types.includes(e.type) && (f.status === ALL || e.status === f.status));
  const openEvent = all.find((e) => e.id === f.event) ?? null;

  if (!can("operations.manage")) {
    return (
      <ScreenFrame path="/calendar">
        <ForbiddenState />
      </ScreenFrame>
    );
  }

  const toggleType = (t: string, on: boolean) => {
    const next = new Set(hidden);
    if (on) next.delete(t);
    else next.add(t);
    setF({ hide: [...next].join(",") });
  };

  const rangeLabel = range.fromDate === range.toDate ? range.fromDate : `${range.fromDate} to ${range.toDate}`;

  let body;
  if (f.view === "kanban") body = <KanbanBoard stationFilter={f.station === ALL ? undefined : f.station} />;
  else if (events.isPending) body = <LoadingState label="Loading calendar" rows={6} />;
  else if (events.error) body = <ErrorState error={events.error} onRetry={() => void events.refetch()} />;
  else if (f.view === "gantt")
    body = <GanttChart date={range.fromDate} events={shown} stations={(stations.data?.items ?? []).filter((s) => s.status === "active" && (f.station === ALL || s.id === f.station))} zoom={Number(f.zoom) || 6} onZoom={(z) => setF({ zoom: String(z) })} onOpen={(id) => setF({ event: id })} />;
  else if (shown.length === 0) body = <EmptyState icon="calendar" title="No events in this range" description="Change the date range or the event filters." />;
  else body = <CalendarGrid kind={kind} range={range} events={shown} onOpen={(id) => setF({ event: id })} onPickDay={(d) => setF({ range: "day", date: d })} />;

  return (
    <ScreenFrame path="/calendar">
      <div className="flex flex-col gap-4">
        <Tabs value={f.view} onValueChange={(v) => setF({ view: v })} className="flex flex-col gap-4">
          <TabsList aria-label="Calendar views">
            <TabsTrigger value="calendar">Calendar</TabsTrigger>
            <TabsTrigger value="kanban">Kanban</TabsTrigger>
            <TabsTrigger value="gantt">Gantt</TabsTrigger>
          </TabsList>
          <TabsContent value={f.view} className="flex flex-col gap-4">

        {f.view !== "kanban" ? (
          <FilterBar label="Calendar filters" onReset={reset}>
            {f.view === "calendar" ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cal-range">Range</Label>
                <Select id="cal-range" value={kind} onValueChange={(v) => setF({ range: v })} options={RANGES} />
              </div>
            ) : null}
            {kind === "custom" ? (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="cal-from">From</Label>
                  <DatePicker id="cal-from" value={range.fromDate} onChange={(v) => setF({ from: v })} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="cal-to">To (at most 62 days)</Label>
                  <DatePicker id="cal-to" value={range.toDate} onChange={(v) => setF({ to: v })} />
                </div>
              </>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <Button icon="chevronLeft" variant="secondary" aria-label="Previous period" onClick={() => setF({ date: stepAnchor(kind, range.fromDate, -1) })}>
                  Previous
                </Button>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="cal-date">Date</Label>
                  <DatePicker id="cal-date" value={f.date || today} onChange={(v) => setF({ date: v })} />
                </div>
                <Button icon="chevronRight" variant="secondary" aria-label="Next period" onClick={() => setF({ date: stepAnchor(kind, range.fromDate, 1) })}>
                  Next
                </Button>
                <Button icon="calendar" variant="ghost" onClick={() => setF({ date: today })}>
                  Today
                </Button>
              </div>
            )}
            <div className="flex min-w-40 flex-col gap-1.5">
              <Label htmlFor="cal-station">Station</Label>
              <Select id="cal-station" value={f.station} onValueChange={(v) => setF({ station: v })} options={[{ value: ALL, label: "All stations" }, ...(stations.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))]} />
            </div>
            <div className="flex min-w-40 flex-col gap-1.5">
              <Label htmlFor="cal-status">Status</Label>
              <Select id="cal-status" value={f.status} onValueChange={(v) => setF({ status: v })} options={[{ value: ALL, label: "All statuses" }, ...statuses.map((s) => ({ value: s, label: s.replace(/_/g, " ") }))]} />
            </div>
            <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
              <legend className="mb-1 text-sm font-medium">Event types</legend>
              {CALENDAR_EVENT_TYPES.map((t) => (
                <label key={t} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={!hidden.has(t)} onCheckedChange={(c) => toggleType(t, c === true)} aria-label={EVENT_LABEL[t]} />
                  {EVENT_LABEL[t]}
                </label>
              ))}
            </fieldset>
          </FilterBar>
        ) : (
          <FilterBar label="Board filters" onReset={reset}>
            <div className="flex min-w-40 flex-col gap-1.5">
              <Label htmlFor="kb-station">Station</Label>
              <Select id="kb-station" value={f.station} onValueChange={(v) => setF({ station: v })} options={[{ value: ALL, label: "All stations" }, ...(stations.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))]} />
            </div>
          </FilterBar>
        )}
        {f.view !== "kanban" ? <p className="text-sm text-foreground-muted" aria-live="polite">Showing {rangeLabel}. Membership events never block stations.</p> : null}
        {body}
          </TabsContent>
        </Tabs>
      </div>
      <EventPanel event={openEvent} open={Boolean(f.event)} onClose={() => setF({ event: "" })} />
    </ScreenFrame>
  );
}
