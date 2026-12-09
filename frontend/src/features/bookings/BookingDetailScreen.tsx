"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { Icon } from "@/design-system/icons";
import { ErrorState, ForbiddenState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { BookingStatusBadges } from "./BookingStatusBadges";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatDuration, formatInstant, formatMoney, formatMoneyOrNone } from "@/lib/formatting";
import { useBooking, useLiveFloor } from "@/lib/query/hooks";
import { BookingBillingPanel } from "@/features/documents/BookingBillingPanel";
import { BookingPaymentSummary } from "./BookingPaymentSummary";
import { BookingBarPanel } from "@/features/bar/BookingBarPanel";
import { SessionClock } from "@/features/live-floor/FloorTimers";
import { useFloorClock } from "@/features/live-floor/use-floor-clock";
import { BookingActions } from "./actions";
import { UnpaidBadge } from "./UnpaidBadge";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
      <dt className="text-sm text-foreground-muted">{label}</dt>
      <dd className="text-sm font-medium sm:text-right">{children}</dd>
    </div>
  );
}

export function BookingDetailScreen({ id }: { id: string }) {
  const venue = useVenue();
  const { can } = useSession();
  const q = useBooking(id);
  // The running timer reads server time from the live floor response (shared cache with the Live Floor screen).
  const isLive = q.data?.booking.state === "live";
  const floor = useLiveFloor({ enabled: isLive });
  const serverNow = useFloorClock(floor.data?.at, floor.dataUpdatedAt);
  const fmt = (iso: string) => formatInstant(iso, venue.timezone);

  let body: ReactNode;
  if (!can("operations.manage")) body = <ForbiddenState />;
  else if (q.isPending) body = <LoadingState label="Loading booking" />;
  else if (q.error) body = <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  else {
    const { booking: b, quote, allocations, session, payments, shifts } = q.data;
    const shifted = b.currentStartAt !== b.originalStartAt;
    body = (
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Booking</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <dl className="flex flex-col gap-2">
              <Row label="Status">
                <BookingStatusBadges booking={b} />
              </Row>
              <Row label="Customer">
                <Link className="text-primary-text underline-offset-2 hover:underline" href={`/customers/${b.customerId}`}>
                  {b.customerName}
                </Link>
              </Row>
              <Row label="Station">{b.stationName}</Row>
              <Row label="Game">{b.gameName ?? "No game"}</Row>
              <Row label="Players">{b.players}</Row>
              <Row label="Accessory">{b.accessoryNames?.length ? b.accessoryNames.join(", ") : b.accessoryId ? "1 unit" : "None"}</Row>
              <Row label="Payment mode">{({ upi: "UPI", cash: "Cash", razorpay: "Razorpay" } as Record<string, string>)[b.payment?.method ?? b.paymentMethod ?? ""] ?? ((b.total && Number(b.total.amountMinor) === 0) ? "Nothing to pay" : "Not recorded yet")}</Row>
              {b.payment?.status === "awaiting_confirmation" ? <Row label="Payment">Awaiting payment confirmation</Row> : <BookingPaymentSummary bookingId={b.id} Row={Row} />}
              {!b.payment?.utr && b.payment?.claimedUtr ? <Row label="UTR from customer">{b.payment.claimedUtr}</Row> : null}
              {b.payment?.note ? <Row label="Payment note">{b.payment.note}</Row> : null}
              {b.includedMinutes ? <Row label="Included membership minutes">{formatDuration(b.includedMinutes)}</Row> : null}
              {b.rewardMinutes ? <Row label="Reward minutes">{formatDuration(b.rewardMinutes)}</Row> : null}
              <Row label="Total">{formatMoneyOrNone(b.total)}</Row>
              {b.state === "live" && b.due ? <Row label="Unpaid"><UnpaidBadge due={b.due} /></Row> : null}
            </dl>
            {b.state === "live" && serverNow !== null ? (
              <div className="rounded-md border p-3" data-testid="booking-live-clock">
                <SessionClock label={`${b.stationName} session`} startedAt={session?.startedAt ?? null} fallbackStartAt={b.currentStartAt} endsAt={b.currentEndAt} nowMs={serverNow} customerName={b.customerName} />
              </div>
            ) : null}
            <BookingActions booking={b} session={session} size="md" />
            {b.permittedActions.length === 0 ? (
              <p className="text-sm text-foreground-muted">No actions are available in the current state.</p>
            ) : null}
          </CardContent>
        </Card>

        <BookingBarPanel bookingId={b.id} state={b.state} />

        <Card>
          <CardHeader>
            <CardTitle>Time</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="flex flex-col gap-2">
              <Row label="Original interval">
                {fmt(b.originalStartAt)} to {formatInstant(b.originalEndAt, venue.timezone, { timeStyle: "short" })}
              </Row>
              <Row label="Current interval">
                {fmt(b.currentStartAt)} to {formatInstant(b.currentEndAt, venue.timezone, { timeStyle: "short" })}
              </Row>
              <Row label="Reserved duration">{formatDuration(b.durationMinutes)}</Row>
              <Row label="Shift allowance">{b.shiftUid ? "Used (1 of 1)" : "Available (0 of 1 used)"}</Row>
              {b.shiftUid ? <Row label="Shift UID">{b.shiftUid}</Row> : null}
              {shifted && !b.shiftUid ? <Row label="Changed">Interval differs from the original</Row> : null}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Shift history</CardTitle>
          </CardHeader>
          <CardContent>
            {shifts.length === 0 ? (
              <p className="text-sm text-foreground-muted">This booking has not been shifted.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {shifts.map((s) => (
                  <li key={s.shiftUid} className="rounded-md border p-3 text-sm">
                    <p className="font-medium">Shift UID {s.shiftUid}</p>
                    <p>
                      {fmt(s.fromStartAt)} moved to {fmt(s.toStartAt)}
                    </p>
                    {s.reason && s.reason !== "No reason given" ? <p className="text-foreground-muted">Reason: {s.reason}</p> : null}
                    <p className="text-xs text-foreground-subtle">Recorded {fmt(s.at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Session</CardTitle>
          </CardHeader>
          <CardContent>
            {session ? (
              <dl className="flex flex-col gap-2">
                <Row label="State">
                  <StatusBadge kind="session" value={session.state} />
                </Row>
                <Row label="Started">{session.startedAt ? fmt(session.startedAt) : "Not started"}</Row>
                <Row label="Ended">{session.endedAt ? fmt(session.endedAt) : "Still running"}</Row>
                <Row label="Reserved">{formatDuration(session.reservedMinutes)}</Row>
                <Row label="Actual">{session.actualMinutes === null ? "Not finished" : formatDuration(session.actualMinutes)}</Row>
              </dl>
            ) : (
              <p className="text-sm text-foreground-muted">No session has started. Actual times are recorded at check-in and completion, separate from the booked times.</p>
            )}
            <p className="mt-3 text-xs text-foreground-muted">No overtime is charged. For extra play, create a new booking.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Quote</CardTitle>
          </CardHeader>
          <CardContent>
            {quote ? (
              <ul className="flex flex-col gap-1 text-sm">
                {quote.lines.map((l) => (
                  <li key={l.label} className="flex justify-between gap-4">
                    <span>{l.label}</span>
                    <span>{formatMoney(l.amount)}</span>
                  </li>
                ))}
                <li className="mt-1 flex justify-between gap-4 border-t pt-2 font-medium">
                  <span>Total</span>
                  <span>{formatMoney(quote.total)}</span>
                </li>
              </ul>
            ) : (
              <p className="text-sm text-foreground-muted">No itemized quote is stored for this booking.</p>
            )}
          </CardContent>
        </Card>

        <BookingBillingPanel bookingId={b.id} state={b.state} />

        <Card>
          <CardHeader>
            <CardTitle>Payments and allocations</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {payments === null ? (
              <p className="text-foreground-muted">
                Payment records are not available here.
                {b.paid ? ` Captured ${formatMoney(b.paid.captured)}, refunded ${formatMoney(b.paid.refunded)}.` : ""}
              </p>
            ) : payments.length === 0 ? (
              <p className="text-foreground-muted">No payments recorded.</p>
            ) : null}
            {(payments ?? []).map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2">
                <span>
                  {p.method} {formatMoney(p.amount)}
                </span>
                <StatusBadge kind="payment" value={p.status} />
              </div>
            ))}
            <div className="border-t pt-2">
              <p className="font-medium">Allocations</p>
              {allocations === null ? <p className="text-foreground-muted">Allocations are not available here.</p> : null}
              {(allocations ?? []).map((a) => (
                <p key={a.id} className="text-foreground-muted">
                  {fmt(a.startAt)} to {formatInstant(a.endAt, venue.timezone, { timeStyle: "short" })} ({a.active ? "active" : "released"})
                </p>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <ScreenFrame
      path="/bookings"
      title={q.data ? `Booking for ${q.data.booking.customerName}` : "Booking"}
      description="Original and current interval, shift history, payments and actions."
      actions={
        <Link href="/bookings" className={buttonVariants({ variant: "secondary" })}>
          <Icon name="chevronLeft" /> All bookings
        </Link>
      }
    >
      {body}
    </ScreenFrame>
  );
}
