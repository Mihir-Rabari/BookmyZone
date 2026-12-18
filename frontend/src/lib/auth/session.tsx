"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { ApiError, getApiClient } from "@/lib/api";
import type { Session } from "@/lib/api";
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
  /** Signed in, but the account must set up an authenticator app before it can use the admin. */
  mfaEnrollment: boolean;
  session: Session | null;
  venueId: string | null;
  noVenueAccess: boolean;
  setVenueId: (id: string) => void;
  can: (permission: Permission | undefined) => boolean;
  /** Signs out and goes to `to` (default the sign-in page). The phone console passes /login?next=/fast so signing back in returns there. */
  logout: (to?: string) => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/** Fetches the session. 401 is a normal "anonymous" outcome, not an error. */
export async function fetchSessionState(): Promise<SessionState> {
  try {
    return { kind: "authenticated", session: await getApiClient().auth.session() };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      const details = e.details as { reason?: unknown } | undefined;
      return { kind: "anonymous", mfaRequired: e.code === "MFA_REQUIRED", mfaEnrollment: e.code === "MFA_REQUIRED" && details?.reason === "enrollment_required" };
    }
    throw e;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [chosenVenue, setChosenVenue] = useState<string | null>(null);
  const q = useQuery({ queryKey: queryKeys.session, queryFn: fetchSessionState, staleTime: 60_000 });

  const state = q.data;
  const session = state?.kind === "authenticated" ? state.session : null;
  const venueId =
    session && (session.venues.some((v) => v.id === chosenVenue) ? chosenVenue : (session.venues[0]?.id ?? null));
  const role = session ? ((venueId && session.venueRoles?.[venueId]) || session.user.role) : undefined;
  // Authenticated but without any venue: the UI shows a "no venue access" state.
  const noVenueAccess = Boolean(session) && session!.venues.length === 0;

  const setVenueId = useCallback(
    (id: string) => {
      // Tenant switch: drop everything tied to the previous venue.
      qc.removeQueries({ queryKey: ["venue"] });
      setChosenVenue(id);
    },
    [qc],
  );

  const logout = useCallback(async (to: string = "/login") => {
    // Clear local state only after the server confirmed: on failure the cookie may still be valid.
    await getApiClient().auth.logout();
    markSessionAnonymous(qc, ANONYMOUS);
    router.replace("/login");
  }, [qc, router]);

  const value = useMemo<SessionContextValue>(
    () => ({
      status: q.isPending ? "loading" : session ? "authenticated" : "anonymous",
      mfaRequired: state?.kind === "anonymous" && state.mfaRequired,
      mfaEnrollment: state?.kind === "anonymous" && state.mfaEnrollment === true,
      session,
      venueId: venueId ?? null,
      noVenueAccess,
      setVenueId,
      can: (p) => can(role, p),
      logout,
    }),
    [q.isPending, session, state, venueId, role, noVenueAccess, setVenueId, logout],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>");
  return ctx;
}

/** Current venue id. Only call under the protected (admin) layout. */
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
