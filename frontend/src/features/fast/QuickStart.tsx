"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { CheckInDialog } from "@/features/bookings/BookingActions";
import { useBookingMutations } from "@/features/bookings/hooks";
import { useVenue } from "@/lib/auth/session";
import { describeError } from "@/lib/api";
import { formatInstant } from "@/lib/formatting";
import type { Booking } from "@/lib/api/schemas";

/** True when the server lets this booking be started (checked in) right now. */
export const canQuickStart = (b: Booking) => b.permittedActions.includes("check_in");

/**
 * One tap to start a booked session: records the arrival as now, so the timer starts at once.
 * A booking that needs the customer's 6 digit app code opens the normal check-in dialog instead.
 */
export function QuickStart({ booking, label, onDone }: { booking: Booking; label?: string; onDone?: () => void }) {
  const venue = useVenue();
  const { toast } = useToast();
  const { checkIn } = useBookingMutations();
  const [dialog, setDialog] = useState(false);
  const needsCode = Boolean(booking.requiresCheckinCode);
  const text = label ?? `Start ${booking.customerName.split(" ")[0]}`;

  const start = () => {
    if (needsCode) return setDialog(true);
    checkIn.mutate(
      { booking, actualArrivalAt: new Date().toISOString() },
      {
        onSuccess: (r) => {
          const lost = "lostMinutes" in r ? (r.lostMinutes ?? 0) : 0;
          toast({
            title: "Session started",
            description: lost > 0 ? `Ends ${formatInstant(r.booking.currentEndAt, venue.timezone, { timeStyle: "short" })}: ${lost} min short because of the next booking.` : `${booking.customerName} on ${booking.stationName}`,
            tone: lost > 0 ? "warning" : "success",
          });
          onDone?.();
        },
        onError: (e) => toast({ title: "Could not start", description: describeError(e).message, tone: "danger" }),
      },
    );
  };

  return (
    <>
      <Button icon="play" size="lg" className="w-full" loading={checkIn.isPending} onClick={start}>
        {needsCode ? `${text} (enter code)` : text}
      </Button>
      {dialog ? <CheckInDialog booking={booking} open onOpenChange={setDialog} onDone={onDone} /> : null}
    </>
  );
}
