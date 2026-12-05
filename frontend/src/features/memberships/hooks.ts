"use client";

import type { ConsentDetails } from "./autopay-policy";
import { useQuery } from "@tanstack/react-query";
import type { ListParams } from "@/lib/api/schemas";
import { useVenueId } from "@/lib/auth/session";
import { useApi, useVenueMutation } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";

export function useMembershipList(params?: ListParams & { expiringWithinDays?: number }) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).memberships.list(params),
    queryFn: ({ signal }) => api.memberships.list(venueId, params, { signal }),
  });
}

export function useMembership(id: string) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).memberships.detail(id),
    queryFn: ({ signal }) => api.memberships.get(venueId, id, { signal }),
  });
}

/** Renew, cancel renewal and autopay consent. Server response drives the UI; no optimistic updates. */
export function useMembershipActions() {
  const inv = (v: string) => [queryKeys.venue(v).memberships.all, [...queryKeys.venue(v).all, "customer"], [...queryKeys.venue(v).all, "autopay"]];
  const renew = useVenueMutation({
    intent: "membership.renew",
    mutationFn: (c, v: { id: string; expectedVersion: number }) => c.api.memberships.renew(c.venueId, v.id, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
    invalidate: inv,
  });
  const cancelRenewal = useVenueMutation({
    intent: "membership.cancel-renewal",
    mutationFn: (c, v: { id: string; expectedVersion: number }) => c.api.memberships.cancelRenewal(c.venueId, v.id, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
    invalidate: inv,
  });
  const consent = useVenueMutation({
    intent: "membership.consent",
    mutationFn: (c, v: { id: string; granted: boolean; expectedVersion: number } & ConsentDetails) =>
      c.api.memberships.consent(c.venueId, v.id, { granted: v.granted, providerMandateId: v.providerMandateId, scope: v.scope, evidenceRef: v.evidenceRef, acknowledgedPriceMinor: v.acknowledgedPriceMinor }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
    invalidate: inv,
  });
  const confirmUpi = useVenueMutation({
    intent: "membership.confirm-upi",
    mutationFn: (c, v: { id: string; expectedVersion: number; utr: string; notes?: string }) =>
      c.api.memberships.confirmUpi(c.venueId, v.id, { utr: v.utr, ...(v.notes ? { notes: v.notes } : {}) }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
    invalidate: inv,
  });
  return { renew, cancelRenewal, consent, confirmUpi };
}
