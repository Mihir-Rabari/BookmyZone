"use client";

import Link from "next/link";
import { useState } from "react";
import { buttonVariants, Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Icon } from "@/design-system/icons";
import { QuickStart, canQuickStart } from "./QuickStart";
import { BookingStateBadge } from "@/features/bookings/BookingStatusBadges";
import { BookingActions } from "@/features/bookings/actions";
import { addDays, isoToZonedDate, zonedDateStartIso } from "@/features/bookings/time";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoneyOrNone } from "@/lib/formatting";
import { useBookings } from "@/lib/query/hooks";
import { cn } from "@/lib/utils";

const OPEN_STATES = new Set(["live", "confirmed", "pending_payment", "needs_attention"]);

function dayLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  if (date === addDays(today, -1)) return "Yesterday";
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/** The day's bookings as big cards with their actions one tap away. */
export function FastBookings() {
  const venue = useVenue();
  const today = isoToZonedDate(new Date().toISOString(), venue.timezone);
  const [date, setDate] = useState(today);
  const [onlyOpen, setOnlyOpen] = useState(true);
  const day = useBookings({ from: zonedDateStartIso(date, venue.timezone), to: zonedDateStartIso(addDays(date, 1), venue.timezone), limit: 100 });
  const items = (day.data?.items ?? []).filter((b) => !onlyOpen || OPEN_STATES.has(b.state)).sort((a, b) => a.currentStartAt.localeCompare(b.currentStartAt));

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <Button aria-label="Previous day" size="icon" variant="secondary" onClick={() => setDate(addDays(date, -1))}><Icon name="chevronLeft" /></Button>
        <button type="button" onClick={() => setDate(today)} className="flex flex-col items-center px-2">
          <span className="text-section-title">{dayLabel(date, today)}</span>
          <span className="text-caption text-foreground-muted">{date}</span>
        </button>
        <Button aria-label="Next day" size="icon" variant="secondary" onClick={() => setDate(addDays(date, 1))}><Icon name="chevronRight" /></Button>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div role="radiogroup" aria-label="Show" className="inline-flex rounded-xl border bg-surface p-1">
          {[{ v: true, l: "To do" }, { v: false, l: "All" }].map((o) => (
            <button key={o.l} type="button" role="radio" aria-checked={onlyOpen === o.v} onClick={() => setOnlyOpen(o.v)} className={cn("h-9 rounded-lg px-4 text-body font-medium", onlyOpen === o.v ? "bg-primary text-primary-foreground" : "text-foreground-muted")}>
              {o.l}
            </button>
          ))}
        </div>
        <Link href="/fast/new" className={buttonVariants({ size: "md" })}><Icon name="add" /> New</Link>
      </div>

      {day.isPending ? (
        <LoadingState label="Loading bookings" rows={3} />
      ) : day.error ? (
        <ErrorState error={day.error} onRetry={() => void day.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon="bookings" title={onlyOpen ? "Nothing left to do" : "No bookings"} description={onlyOpen ? "Switch to All to see finished and cancelled bookings." : "No bookings on this day."} />
      ) : (
        <ul aria-label="Bookings" className="flex flex-col gap-3">
          {items.map((b) => (
            <li key={b.id} className="flex flex-col gap-3 rounded-2xl border bg-surface p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-body font-semibold">{b.customerName}</p>
                  <p className="truncate text-caption text-foreground-muted">{b.stationName}{b.gameName ? `, ${b.gameName}` : ""}</p>
                </div>
                <BookingStateBadge booking={b} />
              </div>
              <div className="flex items-center justify-between text-body">
                <span className="font-medium" data-numeric>{formatInstant(b.currentStartAt, venue.timezone, { timeStyle: "short" })} <span className="font-normal text-foreground-muted">· {b.durationMinutes} min</span></span>
                <span data-numeric>{formatMoneyOrNone(b.total)}</span>
              </div>
              {canQuickStart(b) ? <QuickStart booking={b} label="Start session" /> : null}
              <BookingActions booking={b} size="md" grid exclude={["check_in", "shift", "cancel", "no_show", "add_bar_order", "change_game"]} />
              <Link href={`/fast/bookings/${b.id}`} className="self-start text-caption text-primary-text underline-offset-4 hover:underline">Open booking</Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
