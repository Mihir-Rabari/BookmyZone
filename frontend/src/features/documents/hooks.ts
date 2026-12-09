"use client";

import { useQuery } from "@tanstack/react-query";
import type { ListParams } from "@/lib/api/schemas";
import { useVenueId } from "@/lib/auth/session";
import { useApi, useVenueMutation } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";

type DocParams = ListParams & { kind?: string; customerId?: string; bookingId?: string; number?: string; from?: string; to?: string };

export function useDocuments(params?: DocParams) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: queryKeys.venue(venueId).documents.list(params), queryFn: ({ signal }) => api.documents.list(venueId, params, { signal }) });
}
export function useDocument(id: string | undefined) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: queryKeys.venue(venueId).documents.detail(id ?? ""), queryFn: ({ signal }) => api.documents.get(venueId, id!, { signal }), enabled: Boolean(id) });
}
export function useBookingInvoice(bookingId: string) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: queryKeys.venue(venueId).documents.booking(bookingId), queryFn: ({ signal }) => api.documents.forBooking(venueId, bookingId, { signal }) });
}
export function usePaymentReceipt(paymentId: string | undefined) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).documents.receipt(paymentId ?? ""),
    queryFn: ({ signal }) => api.documents.receipt(venueId, paymentId!, { signal }),
    enabled: Boolean(paymentId),
    retry: false,
  });
}
export function useDues(params?: ListParams & { customerId?: string }) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: queryKeys.venue(venueId).dues(params), queryFn: ({ signal }) => api.dues.list(venueId, params, { signal }) });
}
export function useCustomerDues(customerId: string, params?: ListParams) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: queryKeys.venue(venueId).customerDues(customerId, params), queryFn: ({ signal }) => api.dues.forCustomer(venueId, customerId, params, { signal }) });
}
export function useCollectDues(customerId: string) {
  return useVenueMutation({
    intent: `dues.collect.${customerId}`,
    mutationFn: (c, v: { amountMinor: string }) => c.api.dues.collectCash(c.venueId, customerId, v, { idempotencyKey: c.idempotencyKey }),
    invalidate: (venueId) => [queryKeys.venue(venueId).duesAll, queryKeys.venue(venueId).bookings.all, queryKeys.venue(venueId).attention.all, queryKeys.venue(venueId).payments.all, queryKeys.venue(venueId).documents.all, queryKeys.venue(venueId).audit()],
  });
}
export function useCollectBookingDue(bookingId: string) {
  return useVenueMutation({
    intent: `booking.collect.${bookingId}`,
    mutationFn: (c, v: { amountMinor?: string; method?: "cash" | "upi"; utr?: string }) => c.api.dues.collectBooking(c.venueId, bookingId, v, { idempotencyKey: c.idempotencyKey }),
    invalidate: (venueId) => [queryKeys.venue(venueId).duesAll, queryKeys.venue(venueId).bookings.all, queryKeys.venue(venueId).attention.all, queryKeys.venue(venueId).payments.all, queryKeys.venue(venueId).documents.all, queryKeys.venue(venueId).audit()],
  });
}
/** Mark unpaid: reverses one manual payment of a booking (the reason is optional). Refreshes dues, attention cases and the booking's documents. */
export function useVoidPayment(bookingId: string, paymentId: string) {
  return useVenueMutation({
    intent: `payment.void.${paymentId}`,
    mutationFn: (c, v: { reason?: string }) => c.api.documents.voidPayment(c.venueId, paymentId, v, { idempotencyKey: c.idempotencyKey }),
    invalidate: (venueId) => [queryKeys.venue(venueId).duesAll, queryKeys.venue(venueId).bookings.all, queryKeys.venue(venueId).attention.all, queryKeys.venue(venueId).payments.all, queryKeys.venue(venueId).documents.booking(bookingId), queryKeys.venue(venueId).documents.all, queryKeys.venue(venueId).audit()],
  });
}
export function useInvoiceSettings() {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: queryKeys.venue(venueId).documents.settings, queryFn: ({ signal }) => api.documents.settings(venueId, { signal }) });
}
export function useUpdateInvoiceSettings() {
  return useVenueMutation({
    intent: "invoice-settings.update",
    mutationFn: (c, v: { input: { taxRateBps?: number | null; taxRegistrationNumber?: string | null; yearStartMonth?: number; taxPlaceOfSupply?: string | null; taxHsnSac?: string | null; taxHsnSacMembership?: string | null; taxInclusive?: true }; expectedVersion: number }) =>
      c.api.documents.updateSettings(c.venueId, v.input, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
    invalidate: (venueId) => [queryKeys.venue(venueId).documents.settings, queryKeys.venue(venueId).audit()],
  });
}
export function useReportRuns(params?: ListParams & { from?: string; to?: string }) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: queryKeys.venue(venueId).reportRuns.list(params), queryFn: ({ signal }) => api.reportRuns.list(venueId, params, { signal }) });
}
export function useReportRun(id: string | undefined) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: queryKeys.venue(venueId).reportRuns.detail(id ?? ""), queryFn: ({ signal }) => api.reportRuns.get(venueId, id!, { signal }), enabled: Boolean(id) });
}
export function useMembershipAutopay(membershipId: string) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: queryKeys.venue(venueId).autopay(membershipId), queryFn: ({ signal }) => api.autopay.get(venueId, membershipId, { signal }) });
}
