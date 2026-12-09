"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { StepUpDialog } from "@/features/auth/step-up-dialog";
import { ForbiddenState, LoadingState } from "@/components/ui/states";
import { useSession } from "@/lib/auth/session";
import { findRoute } from "@/lib/routes";

/**
 * Route guard. UX only: it avoids flashing admin screens to anonymous users.
 * The backend authorizes every request regardless.
 */
function NoVenueAccess() {
  const { logout } = useSession();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mx-auto max-w-xl p-8">
      <div role="alert" data-state="no-venue-access" className="flex flex-col items-center gap-2 rounded-lg border p-8 text-center">
        <h2 className="text-base font-semibold">No venue access</h2>
        <p className="text-sm text-foreground-muted">Your account is signed in but has no venue assigned. Ask a venue owner to grant you access, then sign in again.</p>
        {error ? <p role="alert" className="text-sm text-tone-danger-fg">{error}</p> : null}
        <Button icon="logout"
          variant="secondary"
          loading={signingOut}
          onClick={async () => {
            setSigningOut(true);
            setError(null);
            try {
              await logout();
            } catch {
              setError("Sign out failed. You are still signed in. Check your connection and try again.");
              setSigningOut(false);
            }
          }}
        >
          Sign out
        </Button>
      </div>
    </div>
  );
}

function Guard({ children }: { children: ReactNode }) {
  const { status, mfaRequired, mfaEnrollment, can, noVenueAccess, session } = useSession();
  const mustChangePassword = session?.mustChangePassword === true;
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    if (status !== "anonymous") return;
    const next = encodeURIComponent(search ? `${pathname}?${search}` : pathname);
    router.replace(mfaEnrollment ? `/mfa/setup?next=${next}` : mfaRequired ? `/mfa?next=${next}` : `/login?next=${next}`);
  }, [status, mfaRequired, mfaEnrollment, router, pathname, search]);

  useEffect(() => {
    if (status === "authenticated" && mustChangePassword) router.replace("/change-password");
  }, [status, mustChangePassword, router]);

  if (status !== "authenticated" || mustChangePassword) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <LoadingState label="Checking your session" rows={3} />
      </div>
    );
  }
  if (noVenueAccess) return <NoVenueAccess />;
  const route = findRoute(pathname);
  return (
    <AppShell>
      {can(route?.permission) ? children : <ForbiddenState />}
      <StepUpDialog />
    </AppShell>
  );
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Guard>{children}</Guard>
    </Suspense>
  );
}
