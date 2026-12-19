import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, getApiClient } from "@/lib/api";
import type { Session } from "@/lib/api";
import { cookieJar } from "@/lib/api/cookie-jar";
import { loadServerConfig, subscribeServerConfig } from "@/lib/config/server";
import { markSessionAnonymous } from "@/lib/query/client";
import { queryKeys } from "@/lib/query/keys";
import { can, type Permission } from "@/lib/permissions";

export type SessionState =
  | { kind: "authenticated"; session: Session }
  | { kind: "anonymous"; mfaRequired: boolean; mfaEnrollment?: boolean };

export const ANONYMOUS: SessionState = { kind: "anonymous", mfaRequired: false };

interface SessionContextValue {
  status: "loading" | "authenticated" | "anonymous";
  mfaRequired: boolean;
  mfaEnrollment: boolean;
  session: Session | null;
  venueId: string | null;
  noVenueAccess: boolean;
  ready: boolean;
  error: Error | null;
  refetch: () => void;
  setVenueId: (id: string) => void;
  can: (permission: Permission | undefined) => boolean;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/** Fetches the session. 401 is a normal "anonymous" outcome, not an error. */
export async function fetchSessionState(): Promise<SessionState> {
  try {
    return { kind: "authenticated", session: await getApiClient().auth.session() };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      const details = e.details as { reason?: unknown } | undefined;
      return {
        kind: "anonymous",
        mfaRequired: e.code === "MFA_REQUIRED",
        mfaEnrollment: e.code === "MFA_REQUIRED" && details?.reason === "enrollment_required",
      };
    }
    throw e;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [ready, setReady] = useState(false);
  const [chosenVenue, setChosenVenue] = useState<string | null>(null);

  // Hydrate persisted server URL and session cookies before first API call.
  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.all([loadServerConfig(), cookieJar.load()]);
      if (active) setReady(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  // Re-check session whenever server config changes.
  useEffect(() => {
    return subscribeServerConfig(() => {
      void qc.invalidateQueries({ queryKey: queryKeys.session });
    });
  }, [qc]);

  const q = useQuery({
    queryKey: queryKeys.session,
    queryFn: fetchSessionState,
    staleTime: 60_000,
    enabled: ready,
  });

  const state = q.data;
  const session = state?.kind === "authenticated" ? state.session : null;
  const venueId =
    session && (session.venues.some((v) => v.id === chosenVenue) ? chosenVenue : (session.venues[0]?.id ?? null));
  const role = session ? ((venueId && session.venueRoles?.[venueId]) || session.user.role) : undefined;
  const noVenueAccess = Boolean(session) && session!.venues.length === 0;

  const setVenueId = useCallback(
    (id: string) => {
      qc.removeQueries({ queryKey: ["venue"] });
      qc.removeQueries({ queryKey: ["bar"] });
      setChosenVenue(id);
    },
    [qc],
  );

  const logout = useCallback(async () => {
    try {
      await getApiClient().auth.logout();
    } finally {
      await cookieJar.clear();
      qc.removeQueries({ queryKey: ["bar"] });
      markSessionAnonymous(qc, ANONYMOUS);
    }
  }, [qc]);

  const value = useMemo<SessionContextValue>(
    () => ({
      status: !ready || q.isPending ? "loading" : session ? "authenticated" : "anonymous",
      mfaRequired: state?.kind === "anonymous" && state.mfaRequired,
      mfaEnrollment: state?.kind === "anonymous" && state.mfaEnrollment === true,
      session,
      venueId: venueId ?? null,
      noVenueAccess,
      ready,
      error: q.error instanceof Error ? q.error : null,
      refetch: () => void q.refetch(),
      setVenueId,
      can: (p) => can(role, p),
      logout,
    }),
    [ready, q.isPending, q.error, q.refetch, session, state, venueId, role, noVenueAccess, setVenueId, logout],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>");
  return ctx;
}

export function useVenueId(): string {
  const { venueId } = useSession();
  if (!venueId) throw new Error("useVenueId requires an authenticated session");
  return venueId;
}

export function useVenue() {
  const { session, venueId } = useSession();
  const venue = session?.venues.find((v) => v.id === venueId);
  if (!venue) throw new Error("useVenue requires an authenticated session");
  return venue;
}
