import { StatusBadge } from "@/components/ui/status-badge";
import type { Booking } from "@/lib/api/schemas";

type Payment = NonNullable<Booking["payment"]>;
export type PaymentStatus = Payment["status"];

/** A confirmed booking whose money has not (fully) arrived is "Booked", never "Confirmed": the slot is secured, the payment is not. */
export function isBookedUnpaid(state: string, status?: PaymentStatus): boolean {
  return state === "confirmed" && (status === "unpaid" || status === "part_paid");
}

/** Cancelled and expired bookings owe nothing, so a payment badge would only add noise. */
export function showsPaymentBadge(state: string, status?: PaymentStatus): status is PaymentStatus {
  return status !== undefined && state !== "cancelled" && state !== "expired";
}

/** The booking state; "Booked" instead of "Confirmed" while the money has not arrived. */
export function BookingStateBadge({ booking }: { booking: Pick<Booking, "state" | "payment"> }) {
  return isBookedUnpaid(booking.state, booking.payment?.status) ? <StatusBadge kind="bookingDisplay" value="booked" /> : <StatusBadge kind="booking" value={booking.state} />;
}

/** What the money says, as its own badge. Renders nothing when the booking carries no payment status or owes nothing (cancelled, expired). */
export function PaymentStatusBadge({ booking }: { booking: Pick<Booking, "state" | "payment"> }) {
  const status = booking.payment?.status;
  return showsPaymentBadge(booking.state, status) ? <StatusBadge kind="bookingPayment" value={status} /> : null;
}

/** The booking state next to its own payment status. */
export function BookingStatusBadges({ booking }: { booking: Pick<Booking, "state" | "payment"> }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <BookingStateBadge booking={booking} />
      <PaymentStatusBadge booking={booking} />
    </span>
  );
}
