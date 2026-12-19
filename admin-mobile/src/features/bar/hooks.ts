import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { createBarApi, type BarOrderState } from "@/lib/api/bar";
import { useVenueId } from "@/lib/auth/session";
import { queryKeys } from "@/lib/query/keys";

export function useBarApi() {
  const venueId = useVenueId();
  return useMemo(() => createBarApi(venueId), [venueId]);
}

const key = (venueId: string, ...rest: unknown[]) => ["bar", venueId, ...rest] as const;

export function useBarItems() {
  const api = useBarApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: key(venueId, "items"),
    queryFn: ({ signal }) => api.items("all", signal).then((r) => r.items),
  });
}

export function useBarOrders(state: BarOrderState = "open") {
  const api = useBarApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: key(venueId, "orders", state),
    queryFn: ({ signal }) => api.orders(state, signal),
    refetchInterval: state === "open" ? 15_000 : false,
  });
}

export function useBarTab(bookingId: string | null, enabled = true) {
  const api = useBarApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: key(venueId, "tab", bookingId),
    queryFn: ({ signal }) => api.tab(bookingId!, signal),
    enabled: enabled && Boolean(bookingId),
  });
}

export function useBarMutation<V, R>(fn: (api: ReturnType<typeof useBarApi>, v: V) => Promise<R>) {
  const api = useBarApi();
  const venueId = useVenueId();
  const qc = useQueryClient();
  return useMutation<R, Error, V>({
    mutationFn: (v) => fn(api, v),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["bar", venueId] }),
        qc.invalidateQueries({ queryKey: queryKeys.venue(venueId).bookings.all }),
        qc.invalidateQueries({ queryKey: queryKeys.venue(venueId).liveFloor() }),
      ]);
    },
  });
}
