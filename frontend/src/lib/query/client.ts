import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/lib/api/errors";
import { recordDiag } from "@/lib/diagnostics";
import { isStepUpRequired } from "@/lib/auth/step-up";
import { queryKeys } from "@/lib/query/keys";
import { retryDelayMs, shouldRetryRead } from "@/lib/api/error-messages";

export const AUTH_FAILURE_CODES = ["AUTH_REQUIRED", "SESSION_EXPIRED", "MFA_REQUIRED"];

export const isAuthFailure = (e: unknown): boolean =>
  e instanceof ApiError && e.status === 401 && AUTH_FAILURE_CODES.includes(e.code) && !isStepUpRequired(e);

/**
 * QueryClient with the app's retry policy: reads retry only on network, 429 and 503
 * (bounded, honoring Retry-After). Mutations never auto-retry. A 401 anywhere calls
 * `onUnauthorized` (clears tenant cache and routes to login).
 */
export function createQueryClient(onUnauthorized?: () => void): QueryClient {
  const handle = (e: unknown) => {
    if (isAuthFailure(e)) {
      const err = e as ApiError;
      recordDiag({ kind: "signed-out", status: err.status, code: err.code, message: err.message });
      onUnauthorized?.();
    }
  };
  return new QueryClient({
    queryCache: new QueryCache({ onError: handle }),
    mutationCache: new MutationCache({ onError: handle }),
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        retry: shouldRetryRead,
        retryDelay: retryDelayMs,
      },
      mutations: { retry: false },
    },
  });
}

/**
 * Drop all cached tenant data and mark the session anonymous. The session query is kept (and
 * updated in place) so mounted observers see the change; clear() would orphan them.
 */
export function markSessionAnonymous(client: QueryClient, anonymous: unknown): void {
  client.removeQueries({ predicate: (q) => q.queryKey[0] !== queryKeys.session[0] });
  client.setQueryData(queryKeys.session, anonymous);
}
