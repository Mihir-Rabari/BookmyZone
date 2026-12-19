import { useQuery } from "@tanstack/react-query";
import type { ListParams } from "@/lib/api/schemas";
import { useVenueId } from "@/lib/auth/session";
import { useApi, useVenueMutation } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";

export function useBookingInvoice(bookingId: string) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).documents.booking(bookingId),
    queryFn: ({ signal }) => api.documents.forBooking(venueId, bookingId, { signal }),
  });
}

export function useCustomerDues(customerId: string, params?: ListParams) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).customerDues(customerId, params),
    queryFn: ({ signal }) => api.dues.forCustomer(venueId, customerId, params, { signal }),
    enabled: Boolean(customerId),
  });
}

export function useCollectDues(customerId: string) {
  return useVenueMutation({
    intent: `dues.collect.${customerId}`,
    mutationFn: (c, v: { amountMinor: string }) =>
      c.api.dues.collectCash(c.venueId, customerId, v, { idempotencyKey: c.idempotencyKey }),
    invalidate: (venueId) => [
      queryKeys.venue(venueId).duesAll,
      queryKeys.venue(venueId).bookings.all,
      queryKeys.venue(venueId).attention.all,
      queryKeys.venue(venueId).payments.all,
      queryKeys.venue(venueId).documents.all,
      queryKeys.venue(venueId).liveFloor(),
    ],
  });
}

export function useCollectBookingDue(bookingId: string) {
  return useVenueMutation({
    intent: `booking.collect.${bookingId}`,
    mutationFn: (c, v: { amountMinor?: string; method?: "cash" | "upi"; utr?: string }) =>
      c.api.dues.collectBooking(c.venueId, bookingId, v, { idempotencyKey: c.idempotencyKey }),
    invalidate: (venueId) => [
      queryKeys.venue(venueId).duesAll,
      queryKeys.venue(venueId).bookings.all,
      queryKeys.venue(venueId).attention.all,
      queryKeys.venue(venueId).payments.all,
      queryKeys.venue(venueId).documents.all,
      queryKeys.venue(venueId).liveFloor(),
    ],
  });
}
