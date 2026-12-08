"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
  type UseMutationOptions,
} from "@tanstack/react-query";
import { useRef } from "react";
import { getApiClient, type ApiClient } from "@/lib/api";
import { createIntentKeys } from "@/lib/api/idempotency";
import type { ListParams, ResourceKind } from "@/lib/api/schemas";
import { useVenueId } from "@/lib/auth/session";
import { queryKeys } from "./keys";

/** The app ApiClient. Prefer the hooks below; use this for custom queries. */
export const useApi = (): ApiClient => getApiClient();

// ---------- generic mutation with idempotency + invalidation ----------
export interface VenueMutationContext {
  api: ApiClient;
  venueId: string;
  /** Stable for the same intent + payload (safe retry); new when the payload changes. */
  idempotencyKey: string;
}

/**
 * Mutation wrapper that: (1) supplies a stable Idempotency-Key per intent and payload,
 * (2) blocks double submits via `isPending`, (3) invalidates the given keys on success,
 * (4) never updates cache optimistically. Do not show success UI before onSuccess.
 */
export function useVenueMutation<TVars, TData>(opts: {
  /** Unique intent name, e.g. "booking.create". */
  intent: string;
  mutationFn: (ctx: VenueMutationContext, vars: TVars) => Promise<TData>;
  /** Keys to invalidate on success. Defaults to the whole venue cache. */
  invalidate?: (venueId: string, data: TData, vars: TVars) => QueryKey[];
  /**
   * "none" only marks the keys stale. For a mutation whose success navigates away: refetching the screen's active queries
   * started requests that the navigation then aborted. The next screen refetches stale data when it mounts.
   */
  refetch?: "active" | "none";
  options?: Omit<UseMutationOptions<TData, Error, TVars>, "mutationFn">;
}) {
  const api = useApi();
  const venueId = useVenueId();
  const qc = useQueryClient();
  const keys = useRef(createIntentKeys()).current;
  return useMutation<TData, Error, TVars>({
    ...opts.options,
    mutationFn: (vars) =>
      opts.mutationFn({ api, venueId, idempotencyKey: keys.keyFor(opts.intent, vars) }, vars),
    onSuccess: async (data, vars, ...rest) => {
      keys.release(opts.intent);
      const toInvalidate = opts.invalidate?.(venueId, data, vars) ?? [queryKeys.venue(venueId).all];
      await Promise.all(toInvalidate.map((queryKey) => qc.invalidateQueries({ queryKey, refetchType: opts.refetch ?? "active" })));
      await (opts.options?.onSuccess as ((...a: unknown[]) => unknown) | undefined)?.(data, vars, ...rest);
    },
  });
}

// ---------- generic resources (customers, stations, ...) ----------
export function useResourceList<K extends ResourceKind>(kind: K, params?: ListParams, opts?: { enabled?: boolean }) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).resource(kind).list(params),
    queryFn: ({ signal }) => api.resources.list(venueId, kind, params, { signal }),
    enabled: opts?.enabled ?? true,
  });
}

export function useResource<K extends ResourceKind>(kind: K, id: string | undefined) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).resource(kind).detail(id ?? ""),
    queryFn: ({ signal }) => api.resources.get(venueId, kind, id!, { signal }),
    enabled: Boolean(id),
  });
}

/** create/update/archive/restore for a resource kind. Archive, never delete. */
export function useResourceMutations<K extends ResourceKind>(kind: K) {
  const inv = (v: string) => [queryKeys.venue(v).resource(kind).all];
  const create = useVenueMutation({
    intent: `${kind}.create`,
    mutationFn: (c, input: Record<string, unknown>) => c.api.resources.create(c.venueId, kind, input, { idempotencyKey: c.idempotencyKey }),
    invalidate: inv,
  });
  const update = useVenueMutation({
    intent: `${kind}.update`,
    mutationFn: (c, v: { id: string; patch: Record<string, unknown>; expectedVersion: number }) =>
      c.api.resources.update(c.venueId, kind, v.id, v.patch, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
    invalidate: inv,
  });
  const archive = useVenueMutation({
    intent: `${kind}.archive`,
    mutationFn: (c, v: { id: string; expectedVersion: number }) =>
      c.api.resources.archive(c.venueId, kind, v.id, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
    invalidate: inv,
  });
  const restore = useVenueMutation({
    intent: `${kind}.restore`,
    mutationFn: (c, v: { id: string; expectedVersion: number }) =>
      c.api.resources.restore(c.venueId, kind, v.id, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
    invalidate: inv,
  });
  return { create, update, archive, restore };
}

// ---------- domain reads ----------
type BookingListParams = NonNullable<Parameters<ApiClient["bookings"]["list"]>[1]>;

export function useBookings(params?: BookingListParams) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).bookings.list(params),
    queryFn: ({ signal }) => api.bookings.list(venueId, params, { signal }),
  });
}

export function useBooking(id: string | undefined) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).bookings.detail(id ?? ""),
    queryFn: ({ signal }) => api.bookings.get(venueId, id!, { signal }),
    enabled: Boolean(id),
  });
}

/** Live floor. Polls on an interval (default 30 s). Timers must derive from `serverNow`, not the client clock. */
export function useLiveFloor(opts?: { at?: string; refetchIntervalMs?: number | false }) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).liveFloor(opts?.at),
    queryFn: ({ signal }) => api.liveFloor.get(venueId, opts?.at, { signal }),
    refetchInterval: opts?.refetchIntervalMs ?? 30_000,
  });
}

export function useCalendarEvents(params: { from: string; to: string; types?: string[]; stationIds?: string[] }) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).calendar(params),
    queryFn: ({ signal }) => api.calendar.get(venueId, params, { signal }),
  });
}

/** Open attention cases, kept fresh so the sidebar count moves when a customer books. Shares its cache with the Overview card. */
export function useOpenAttentionCount(enabled: boolean) {
  const api = useApi();
  const venueId = useVenueId();
  const params = { state: "open", limit: 100 };
  return useQuery({
    queryKey: queryKeys.venue(venueId).attention.list(params),
    queryFn: ({ signal }) => api.attention.list(venueId, params, { signal }),
    enabled,
    refetchInterval: 30_000,
    select: (p) => p.items.length,
  });
}

export function useAttentionCases(params?: Parameters<ApiClient["attention"]["list"]>[1]) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).attention.list(params),
    queryFn: ({ signal }) => api.attention.list(venueId, params, { signal }),
  });
}

export function useSessions(params?: Parameters<ApiClient["sessions"]["list"]>[1]) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).sessions.list(params),
    queryFn: ({ signal }) => api.sessions.list(venueId, params, { signal }),
  });
}

export function usePayments(params?: ListParams) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).payments.list(params),
    queryFn: ({ signal }) => api.payments.list(venueId, params, { signal }),
  });
}

export function useRefunds(params?: ListParams) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).refunds.list(params),
    queryFn: ({ signal }) => api.refunds.list(venueId, params, { signal }),
  });
}

export function useReport(params: { from: string; to: string; type: string }, enabled = true) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).reports(params),
    queryFn: ({ signal }) => api.reports.get(venueId, params, { signal }),
    enabled,
  });
}

export function useAuditLog(params?: Parameters<ApiClient["audit"]["list"]>[1]) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).audit(params),
    queryFn: ({ signal }) => api.audit.list(venueId, params, { signal }),
  });
}

export function useConfig(kind: Parameters<ApiClient["config"]["get"]>[1]) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).config(kind),
    queryFn: ({ signal }) => api.config.get(venueId, kind, { signal }),
  });
}

export function useDailyClosingPreview(date: string) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).dailyClosing(date),
    queryFn: ({ signal }) => api.dailyClosing.preview(venueId, date, { signal }),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
}

export function useCustomerMemberships(customerId: string | undefined) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).customer(customerId ?? "").memberships,
    queryFn: ({ signal }) => api.customers.memberships(venueId, customerId!, { signal }),
    enabled: Boolean(customerId),
  });
}
