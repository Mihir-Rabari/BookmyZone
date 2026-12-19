import {
  keepPreviousData,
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

export const useApi = (): ApiClient => getApiClient();

export interface VenueMutationContext {
  api: ApiClient;
  venueId: string;
  idempotencyKey: string;
}

export function useVenueMutation<TVars, TData>(opts: {
  intent: string;
  mutationFn: (ctx: VenueMutationContext, vars: TVars) => Promise<TData>;
  invalidate?: (venueId: string, data: TData, vars: TVars) => QueryKey[];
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
      await Promise.all(toInvalidate.map((queryKey) => qc.invalidateQueries({ queryKey })));
      await (opts.options?.onSuccess as ((...a: unknown[]) => unknown) | undefined)?.(data, vars, ...rest);
    },
  });
}

export function useResourceList<K extends ResourceKind>(
  kind: K,
  params?: ListParams,
  options?: { keepPrevious?: boolean; enabled?: boolean },
) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).resource(kind).list(params),
    queryFn: ({ signal }) => api.resources.list(venueId, kind, params, { signal }),
    enabled: options?.enabled ?? true,
    ...(options?.keepPrevious ? { placeholderData: keepPreviousData } : {}),
  });
}

export function useResourceMutations<K extends ResourceKind>(kind: K) {
  const inv = (v: string) => [queryKeys.venue(v).resource(kind).all];
  const create = useVenueMutation({
    intent: `${kind}.create`,
    mutationFn: (c, input: Record<string, unknown>) =>
      c.api.resources.create(c.venueId, kind, input, { idempotencyKey: c.idempotencyKey }),
    invalidate: inv,
  });
  const update = useVenueMutation({
    intent: `${kind}.update`,
    mutationFn: (c, v: { id: string; patch: Record<string, unknown>; expectedVersion: number }) =>
      c.api.resources.update(c.venueId, kind, v.id, v.patch, {
        idempotencyKey: c.idempotencyKey,
        expectedVersion: v.expectedVersion,
      }),
    invalidate: inv,
  });
  return { create, update };
}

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

export function useLiveFloor(opts?: { at?: string; refetchIntervalMs?: number | false; enabled?: boolean }) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).liveFloor(opts?.at),
    queryFn: ({ signal }) => api.liveFloor.get(venueId, opts?.at, { signal }),
    refetchInterval: opts?.refetchIntervalMs ?? 30_000,
    enabled: opts?.enabled ?? true,
  });
}

export function useAttentionCases(params?: Parameters<ApiClient["attention"]["list"]>[1], refetchIntervalMs?: number | false) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).attention.list(params),
    queryFn: ({ signal }) => api.attention.list(venueId, params, { signal }),
    refetchInterval: refetchIntervalMs ?? 30_000,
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

export function useConfig(kind: Parameters<ApiClient["config"]["get"]>[1]) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).config(kind),
    queryFn: ({ signal }) => api.config.get(venueId, kind, { signal }),
  });
}
