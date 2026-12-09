"use client";

import Link from "next/link";
import { BookingActions } from "@/features/bookings/actions";
import { DetailPanel } from "@/components/ui/detail-panel";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { BookingStatusBadges } from "@/features/bookings/BookingStatusBadges";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoneyOrNone } from "@/lib/formatting";
import type { CalendarEvent } from "@/lib/api/schemas";
import { useBooking } from "@/lib/query/hooks";
import { EVENT_LABEL } from "./event-style";

function BookingBody({ id }: { id: string }) {
  const venue = useVenue();
  const q = useBooking(id);
  if (q.isPending) return <LoadingState label="Loading booking" rows={3} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const b = q.data.booking;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <BookingStatusBadges booking={b} />
      <p>
        {b.customerName} on {b.stationName}, {b.gameName}, {b.players} players
      </p>
      <p>
        Current: {formatInstant(b.currentStartAt, venue.timezone)} for {b.durationMinutes} min. Total {formatMoneyOrNone(b.total)}.
      </p>
      {b.shiftUid ? <p>Shift UID {b.shiftUid} (allowance used)</p> : <p>Shift allowance available.</p>}
      <BookingActions booking={b} />
      <Link href={`/bookings/${b.id}`} className="text-primary-text underline-offset-4 hover:underline">
        Open full booking
      </Link>
    </div>
  );
}

export function EventPanel({ event, open, onClose }: { event: CalendarEvent | null; open: boolean; onClose: () => void }) {
  const venue = useVenue();
  return (
    <DetailPanel open={open && Boolean(event)} onOpenChange={(o) => !o && onClose()} title={event?.title ?? "Event"} description={event ? EVENT_LABEL[event.type] : undefined}>
      {event ? (
        <div className="flex flex-col gap-3 text-sm">
          <p>
            {formatInstant(event.start, venue.timezone)}
            {event.end !== event.start ? ` to ${formatInstant(event.end, venue.timezone)}` : ""}
          </p>
          <p>Status: {event.status.replace(/_/g, " ")}</p>
          {event.type === "booking" || event.type === "hold" ? <BookingBody id={event.entityId} /> : null}
          {event.type === "maintenance" ? (
            <Link href="/maintenance" className="text-primary-text underline-offset-4 hover:underline">
              Open maintenance
            </Link>
          ) : null}
          {event.type.startsWith("membership_") ? (
            <Link href={`/memberships/${event.entityId}`} className="text-primary-text underline-offset-4 hover:underline">
              Open membership
            </Link>
          ) : null}
          {event.type.startsWith("membership_") ? <p className="text-xs text-foreground-muted">Membership events do not block stations.</p> : null}
        </div>
      ) : null}
    </DetailPanel>
  );
}
