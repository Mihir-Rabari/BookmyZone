"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { createBarApi, type BarOrderState } from "@/lib/api/bar";
import { useVenueId } from "@/lib/auth/session";

export function useBarApi() {
  const venueId = useVenueId();
  return useMemo(() => createBarApi(venueId), [venueId]);
}

const key = (venueId: string, ...rest: unknown[]) => ["bar", venueId, ...rest] as const;

export function useBarItems() {
  const api = useBarApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: key(venueId, "items"), queryFn: ({ signal }) => api.items("active", signal).then((r) => r.items) });
}

/** Orders still to serve refresh by themselves so a customer's order shows up without a reload. */
export function useBarOrders(state: BarOrderState = "open") {
  const api = useBarApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: key(venueId, "orders", state), queryFn: ({ signal }) => api.orders(state, signal), refetchInterval: state === "open" ? 15_000 : false });
}

export function useBarTab(bookingId: string | null, enabled = true) {
  const api = useBarApi();
  const venueId = useVenueId();
  return useQuery({ queryKey: key(venueId, "tab", bookingId), queryFn: ({ signal }) => api.tab(bookingId!, signal), enabled: enabled && Boolean(bookingId) });
}

/** A mutation that refreshes every bar query (and bookings, whose session end depends on the tab) afterwards. */
export function useBarMutation<V, R>(fn: (api: ReturnType<typeof useBarApi>, v: V) => Promise<R>) {
  const api = useBarApi();
  const venueId = useVenueId();
  const qc = useQueryClient();
  return useMutation<R, Error, V>({
    mutationFn: (v) => fn(api, v),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["bar", venueId] });
    },
  });
}
