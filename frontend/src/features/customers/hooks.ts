"use client";

import { useQuery } from "@tanstack/react-query";
import type { ListParams, PaymentMethod } from "@/lib/api/schemas";
import { useVenueId } from "@/lib/auth/session";
import { useApi, useVenueMutation } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";

export function useCustomerRewards(customerId: string | undefined) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).customer(customerId ?? "").rewards,
    queryFn: ({ signal }) => api.customers.rewards(venueId, customerId!, { signal }),
    enabled: Boolean(customerId),
  });
}

export function useCustomerLedger(customerId: string | undefined, params?: ListParams) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).customer(customerId ?? "").ledger(params),
    queryFn: ({ signal }) => api.customers.ledger(venueId, customerId!, params, { signal }),
    enabled: Boolean(customerId),
  });
}

export function useAddMembership(customerId: string) {
  return useVenueMutation({
    intent: `customer.add-membership.${customerId}`,
    mutationFn: (c, v: { planVersionId: string; startAt: string; paymentMethod: PaymentMethod }) =>
      c.api.customers.addMembership(c.venueId, customerId, v, { idempotencyKey: c.idempotencyKey }),
    invalidate: (venueId) => [queryKeys.venue(venueId).memberships.all, queryKeys.venue(venueId).customer(customerId).memberships],
  });
}
