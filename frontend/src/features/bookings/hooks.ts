"use client";

import { useMutation } from "@tanstack/react-query";
import type { Booking } from "@/lib/api/schemas";
import { useVenueMutation } from "@/lib/query/hooks";
import { useApi } from "@/lib/query/hooks";
import { useVenueId } from "@/lib/auth/session";

type Vars = { booking: Booking };

/** Booking mutations. Each sends the booking's current version and a stable idempotency key. */
export function useBookingMutations() {
  const checkIn = useVenueMutation({
    intent: "booking.check-in",
    mutationFn: (c, v: Vars & { actualArrivalAt: string; reason?: string }) =>
      c.api.bookings.checkIn(c.venueId, v.booking.id, { actualArrivalAt: v.actualArrivalAt, reason: v.reason }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.booking.version }),
  });
  const adjustArrival = useVenueMutation({
    intent: "booking.adjust-arrival",
    mutationFn: (c, v: Vars & { actualArrivalAt: string; reason: string }) =>
      c.api.bookings.adjustArrival(c.venueId, v.booking.id, { actualArrivalAt: v.actualArrivalAt, reason: v.reason }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.booking.version }),
  });
  const shift = useVenueMutation({
    intent: "booking.shift",
    mutationFn: (c, v: Vars & { startAt: string; reason: string }) =>
      c.api.bookings.shift(c.venueId, v.booking.id, { startAt: v.startAt, reason: v.reason }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.booking.version }),
  });
  const cancel = useVenueMutation({
    intent: "booking.cancel",
    mutationFn: (c, v: Vars & { previewId: string; reason: string }) =>
      c.api.bookings.cancel(c.venueId, v.booking.id, { previewId: v.previewId, reason: v.reason }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.booking.version }),
  });
  const noShow = useVenueMutation({
    intent: "booking.no-show",
    mutationFn: (c, v: Vars & { reason: string }) =>
      c.api.bookings.noShow(c.venueId, v.booking.id, { reason: v.reason }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.booking.version }),
  });
  return { checkIn, adjustArrival, shift, cancel, noShow };
}

/** Read-only server calls that carry no idempotency key (search and preview). */
export function useBookingQueries() {
  const api = useApi();
  const venueId = useVenueId();
  const shiftSearch = useMutation({
    mutationFn: (v: { bookingId: string; from: string; to: string }) =>
      api.bookings.shiftSearch(venueId, v.bookingId, { from: v.from, to: v.to }),
  });
  const cancelPreview = useMutation({
    mutationFn: (v: { bookingId: string; reason: string }) => api.bookings.cancelPreview(venueId, v.bookingId, { reason: v.reason }),
  });
  return { shiftSearch, cancelPreview };
}
