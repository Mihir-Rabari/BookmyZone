"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { addDays, zonedDateStartIso } from "@/features/bookings/time";
import { useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import type { CalendarEvent } from "@/lib/api/schemas";
import { cn } from "@/lib/utils";
import { EVENT_LABEL, EVENT_TONE, TONE_CLASS } from "./event-style";
import type { DateRange, RangeKind } from "./range";

/** Events grouped by local day. An event appears on every day it overlaps. */
export function groupByDay(events: CalendarEvent[], days: string[], timezone: string): Map<string, CalendarEvent[]> {
  const out = new Map<string, CalendarEvent[]>(days.map((d) => [d, []]));
  for (const d of days) {
    const s = new Date(zonedDateStartIso(d, timezone)).getTime();
    const e = new Date(zonedDateStartIso(addDays(d, 1), timezone)).getTime();
    for (const ev of events) {
      const es = new Date(ev.start).getTime();
      const ee = new Date(ev.end).getTime();
      if ((es < e && ee > s) || (es === ee && es >= s && es < e)) out.get(d)!.push(ev);
    }
    out.get(d)!.sort((a, b) => a.start.localeCompare(b.start));
  }
  return out;
}

function EventChip({ ev, onOpen, timezone }: { ev: CalendarEvent; onOpen: (id: string) => void; timezone: string }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(ev.id)}
      data-event-type={ev.type}
      className={cn("w-full rounded-md border px-2 py-1 text-left text-xs", TONE_CLASS[EVENT_TONE[ev.type]])}
      aria-label={`${EVENT_LABEL[ev.type]}: ${ev.title}, ${formatInstant(ev.start, timezone, { timeStyle: "short" })}, ${ev.status.replace(/_/g, " ")}`}
    >
      <span className="block font-medium tabular-nums">{formatInstant(ev.start, timezone, { timeStyle: "short" })}</span>
      <span className="block truncate">{ev.title}</span>
    </button>
  );
}

export function CalendarGrid({
  kind,
  range,
  events,
  onOpen,
  onPickDay,
}: {
  kind: RangeKind;
  range: DateRange;
  events: CalendarEvent[];
  onOpen: (eventId: string) => void;
  onPickDay: (date: string) => void;
}) {
  const venue = useVenue();
  const byDay = useMemo(() => groupByDay(events, range.days, venue.timezone), [events, range.days, venue.timezone]);
  const dayLabel = (d: string) => formatInstant(zonedDateStartIso(d, venue.timezone), venue.timezone, { weekday: "short", day: "numeric", month: "short" });

  if (kind === "month") {
    const lead = (new Date(`${range.days[0]}T00:00:00Z`).getUTCDay() + 6) % 7;
    return (
      <div className="overflow-x-auto" data-view="month">
        <div className="grid min-w-[40rem] grid-cols-7 gap-px rounded-lg border bg-border" role="grid" aria-label="Month calendar">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => (
            <div key={w} role="columnheader" className="bg-surface-muted p-2 text-xs font-medium">
              {w}
            </div>
          ))}
          {Array.from({ length: lead }, (_, i) => (
            <div key={`pad-${i}`} className="bg-surface" role="gridcell" aria-hidden="true" />
          ))}
          {range.days.map((d) => {
            const list = byDay.get(d) ?? [];
            return (
              <div key={d} role="gridcell" className="flex min-h-24 flex-col gap-1 bg-surface p-1.5">
                <button type="button" className="self-start text-xs font-semibold text-primary-text hover:underline" onClick={() => onPickDay(d)} aria-label={`Open day ${d}`}>
                  {Number(d.slice(8))}
                </button>
                {list.slice(0, 3).map((ev) => (
                  <EventChip key={ev.id} ev={ev} onOpen={onOpen} timezone={venue.timezone} />
                ))}
                {list.length > 3 ? (
                  <Button variant="link" size="sm" className="h-auto justify-start p-0" onClick={() => onPickDay(d)}>
                    +{list.length - 3} more
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const cols = kind === "week" ? "md:grid-cols-7" : kind === "day" ? "grid-cols-1" : "md:grid-cols-3 xl:grid-cols-4";
  return (
    <div className={cn("grid grid-cols-1 gap-3", cols)} data-view={kind}>
      {range.days.map((d) => {
        const list = byDay.get(d) ?? [];
        return (
          <section key={d} aria-label={dayLabel(d)} className="flex min-h-24 flex-col gap-2 rounded-lg border bg-surface p-2">
            <h3 className="text-sm font-semibold">{dayLabel(d)}</h3>
            {list.length === 0 ? <p className="text-xs text-foreground-muted">No events</p> : null}
            {list.map((ev) => (
              <EventChip key={ev.id} ev={ev} onOpen={onOpen} timezone={venue.timezone} />
            ))}
          </section>
        );
      })}
    </div>
  );
}
