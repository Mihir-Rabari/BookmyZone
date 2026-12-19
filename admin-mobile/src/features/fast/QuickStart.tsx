import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { CheckInModal } from "@/features/bookings/BookingModals";
import { useBookingMutations } from "@/features/bookings/hooks";
import { describeError } from "@/lib/api";
import type { Booking } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";

export const canQuickStart = (b: Booking) => b.permittedActions.includes("check_in");

export function QuickStart({
  booking,
  label,
  onDone,
}: {
  booking: Booking;
  label?: string;
  onDone?: () => void;
}) {
  const venue = useVenue();
  const { toast } = useToast();
  const { checkIn } = useBookingMutations();
  const [modalOpen, setModalOpen] = useState(false);

  const needsCode = Boolean(booking.requiresCheckinCode);
  const text = label ?? `Start ${booking.customerName.split(" ")[0]}`;

  const start = () => {
    if (needsCode) {
      setModalOpen(true);
      return;
    }
    checkIn.mutate(
      { booking, actualArrivalAt: new Date().toISOString() },
      {
        onSuccess: (r) => {
          const lost = "lostMinutes" in r ? (r.lostMinutes ?? 0) : 0;
          toast({
            title: "Session started",
            description:
              lost > 0
                ? `Ends ${formatInstant(r.booking.currentEndAt, venue.timezone, { timeStyle: "short" })}: ${lost} min short because of the next booking.`
                : `${booking.customerName} on ${booking.stationName}`,
            tone: lost > 0 ? "warning" : "success",
          });
          onDone?.();
        },
        onError: (e) =>
          toast({ title: "Could not start", description: describeError(e).message, tone: "danger" }),
      },
    );
  };

  return (
    <>
      <Button
        icon="play"
        size="lg"
        fullWidth
        loading={checkIn.isPending}
        label={needsCode ? `${text} (enter code)` : text}
        onPress={start}
      />
      {modalOpen ? (
        <CheckInModal
          booking={booking}
          visible
          onClose={() => setModalOpen(false)}
          onDone={onDone}
        />
      ) : null}
    </>
  );
}
