import { useQuery } from "@tanstack/react-query";
import { useVenueId } from "@/lib/auth/session";
import { useApi, useVenueMutation } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";

export function useMembership(id: string) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).memberships.detail(id),
    queryFn: ({ signal }) => api.memberships.get(venueId, id, { signal }),
    enabled: Boolean(id),
  });
}

export function useMembershipActions() {
  const inv = (v: string) => [
    queryKeys.venue(v).memberships.all,
    queryKeys.venue(v).attention.all,
    [...queryKeys.venue(v).all, "customer"],
  ];
  const confirmUpi = useVenueMutation({
    intent: "membership.confirm-upi",
    mutationFn: (c, v: { id: string; utr?: string; notes?: string }) =>
      c.api.memberships.confirmUpi(
        c.venueId,
        v.id,
        { ...(v.utr ? { utr: v.utr } : {}), ...(v.notes ? { notes: v.notes } : {}) },
        { idempotencyKey: c.idempotencyKey },
      ),
    invalidate: inv,
  });
  return { confirmUpi };
}
