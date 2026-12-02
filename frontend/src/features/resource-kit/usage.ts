import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { ApiClient } from "@/lib/api";
import type { Booking } from "@/lib/api/schemas";
import { useApi } from "@/lib/query/hooks";
import { useVenueId } from "@/lib/auth/session";
import { queryKeys } from "@/lib/query/keys";

export const ACTIVE_BOOKING_STATES: readonly string[] = ["pending_payment", "confirmed", "live", "released_attention"];

/** Bookings that still hold a resource: active state and not yet ended. */
export function holdingBookings(items: readonly Booking[], now = Date.now()): Booking[] {
  return items.filter((b) => ACTIVE_BOOKING_STATES.includes(b.state) && new Date(b.currentEndAt).getTime() > now);
}

export interface ImpactContext {
  api: ApiClient;
  venueId: string;
  /** Bookings that still hold resources (loaded on demand). */
  bookings: Booking[];
}

export interface Impact {
  /** Reasons the action must not proceed. */
  blocking: string[];
  /** Consequences the admin should acknowledge. */
  warnings: string[];
}

/** Loads active bookings through the query cache when an impact preview or stock check needs them. */
export function useImpactContext(): () => Promise<ImpactContext> {
  const api = useApi();
  const venueId = useVenueId();
  const qc = useQueryClient();
  return useCallback(async () => {
    const page = await qc.fetchQuery({
      queryKey: queryKeys.venue(venueId).bookings.list({ usage: "holding", limit: 100 }),
      queryFn: () => api.bookings.list(venueId, { limit: 100 }),
      staleTime: 0,
    });
    return { api, venueId, bookings: holdingBookings(page.items) };
  }, [api, venueId, qc]);
}
