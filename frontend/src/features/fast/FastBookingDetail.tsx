"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Icon } from "@/design-system/icons";
import { BookingBarPanel } from "@/features/bar/BookingBarPanel";
import { BookingActions } from "@/features/bookings/actions";
import { BookingPaymentSummary } from "@/features/bookings/BookingPaymentSummary";
import { BookingStatusBadges } from "@/features/bookings/BookingStatusBadges";
import { UnpaidBadge } from "@/features/bookings/UnpaidBadge";
import { SessionClock } from "@/features/live-floor/FloorTimers";
import { useFloorClock } from "@/features/live-floor/use-floor-clock";
import { useVenue } from "@/lib/auth/session";
import { formatDuration, formatInstant, formatMoney, formatMoneyOrNone } from "@/lib/formatting";
import { useBooking, useLiveFloor } from "@/lib/query/hooks";
import { QuickStart, canQuickStart } from "./QuickStart";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <dt className="shrink-0 text-body text-foreground-muted">{label}</dt>
      <dd className="min-w-0 text-right text-body font-medium">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border bg-surface p-4">
      <h2 className="mb-1 text-section-title">{title}</h2>
      {children}
    </section>
  );
}

/** One booking on a phone: status and clock first, then the actions, then the bar tab, payment and time details. Stays inside /fast. */
export function FastBookingDetail({ id }: { id: string }) {
  const venue = useVenue();
  const q = useBooking(id);
  const isLive = q.data?.booking.state === "live";
  const floor = useLiveFloor({ enabled: isLive });
  const serverNow = useFloorClock(floor.data?.at, floor.dataUpdatedAt);
  const fmt = (iso: string) => formatInstant(iso, venue.timezone, { timeStyle: "short", dateStyle: "medium" });
  const back = (
    <Link href="/fast/bookings" className={buttonVariants({ variant: "ghost", size: "sm", className: "self-start" })}>
      <Icon name="chevronLeft" /> Bookings
    </Link>
  );

  if (q.isPending) return <>{back}<LoadingState label="Loading booking" rows={3} /></>;
  if (q.error) return <>{back}<ErrorState error={q.error} onRetry={() => void q.refetch()} /></>;
  const { booking: b, quote, session, payments, shifts } = q.data;

  return (
    <>
      {back}
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-page-title">{b.customerName}</h1>
          <p className="text-body text-foreground-muted">{b.stationName}{b.gameName ? `, ${b.gameName}` : ""}, {b.players} {b.players === 1 ? "player" : "players"}</p>
        </div>
        <BookingStatusBadges booking={b} />
      </header>

      {b.state === "live" && serverNow !== null ? (
        <div className="rounded-2xl border border-primary/35 bg-surface p-4" data-testid="booking-live-clock">
          <SessionClock label={`${b.stationName} session`} startedAt={session?.startedAt ?? null} fallbackStartAt={b.currentStartAt} endsAt={b.currentEndAt} nowMs={serverNow} customerName={b.customerName} />
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        {canQuickStart(b) ? <QuickStart booking={b} label="Start session" /> : null}
        <BookingActions booking={b} session={session} size="md" grid exclude={["check_in"]} />
        {b.permittedActions.length === 0 ? <p className="text-body text-foreground-muted">No actions are available in this state.</p> : null}
      </div>

      <BookingBarPanel bookingId={b.id} state={b.state} />

      <Section title="Payment">
        <dl className="divide-y">
          <Row label="Total">{formatMoneyOrNone(b.total)}</Row>
          {b.state === "live" && b.due ? <Row label="Unpaid"><UnpaidBadge due={b.due} /></Row> : null}
          {b.payment?.status === "awaiting_confirmation" ? <Row label="Payment">Awaiting confirmation</Row> : <BookingPaymentSummary bookingId={b.id} Row={Row} />}
          {!b.payment?.utr && b.payment?.claimedUtr ? <Row label="UTR from customer">{b.payment.claimedUtr}</Row> : null}
          {b.includedMinutes ? <Row label="Membership minutes">{formatDuration(b.includedMinutes)}</Row> : null}
          {b.rewardMinutes ? <Row label="Reward minutes">{formatDuration(b.rewardMinutes)}</Row> : null}
        </dl>
        {quote ? (
          <ul className="mt-2 flex flex-col gap-1 border-t pt-3 text-body">
            {quote.lines.map((l) => (
              <li key={l.label} className="flex justify-between gap-4"><span className="text-foreground-muted">{l.label}</span><span data-numeric>{formatMoney(l.amount)}</span></li>
            ))}
          </ul>
        ) : null}
        {payments && payments.length > 0 ? (
          <ul className="mt-2 flex flex-col gap-2 border-t pt-3 text-body">
            {payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2"><span className="capitalize">{p.method} {formatMoney(p.amount)}</span><StatusBadge kind="payment" value={p.status} /></li>
            ))}
          </ul>
        ) : null}
      </Section>

      <Section title="Time">
        <dl className="divide-y">
          <Row label="Booked">{fmt(b.currentStartAt)}</Row>
          <Row label="Ends">{formatInstant(b.currentEndAt, venue.timezone, { timeStyle: "short" })}</Row>
          <Row label="Duration">{formatDuration(b.durationMinutes)}</Row>
          {session ? <Row label="Started">{session.startedAt ? fmt(session.startedAt) : "Not started"}</Row> : null}
          {session?.endedAt ? <Row label="Ended">{fmt(session.endedAt)}</Row> : null}
          {session?.actualMinutes != null ? <Row label="Played">{formatDuration(session.actualMinutes)}</Row> : null}
          {shifts.length > 0 ? <Row label="Shifted from">{fmt(shifts[shifts.length - 1]!.fromStartAt)}</Row> : null}
        </dl>
      </Section>

      <Link href={`/bookings/${b.id}`} className="self-start text-caption text-foreground-muted underline-offset-4 hover:underline">
        Full details in the admin console
      </Link>
    </>
  );
}
