import { StyleSheet, View } from "react-native";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { Booking } from "@/lib/api/schemas";

type Payment = NonNullable<Booking["payment"]>;
export type PaymentStatus = Payment["status"];

export function isBookedUnpaid(state: string, status?: PaymentStatus): boolean {
  return state === "confirmed" && (status === "unpaid" || status === "part_paid");
}

export function showsPaymentBadge(state: string, status?: PaymentStatus): status is PaymentStatus {
  return status !== undefined && state !== "cancelled" && state !== "expired";
}

export function BookingStateBadge({ booking }: { booking: Pick<Booking, "state" | "payment"> }) {
  return isBookedUnpaid(booking.state, booking.payment?.status) ? (
    <StatusBadge kind="bookingDisplay" value="booked" />
  ) : (
    <StatusBadge kind="booking" value={booking.state} />
  );
}

export function PaymentStatusBadge({ booking }: { booking: Pick<Booking, "state" | "payment"> }) {
  const status = booking.payment?.status;
  return showsPaymentBadge(booking.state, status) ? (
    <StatusBadge kind="bookingPayment" value={status} />
  ) : null;
}

export function BookingStatusBadges({ booking }: { booking: Pick<Booking, "state" | "payment"> }) {
  return (
    <View style={styles.row}>
      <BookingStateBadge booking={booking} />
      <PaymentStatusBadge booking={booking} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    justifyContent: "flex-end",
  },
});
