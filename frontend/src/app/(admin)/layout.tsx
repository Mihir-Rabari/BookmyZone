"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, type ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { ForbiddenState, LoadingState } from "@/components/ui/states";
import { useSession } from "@/lib/auth/session";
import { findRoute } from "@/lib/routes";

/**
 * Route guard. UX only: it avoids flashing admin screens to anonymous users.
 * The backend authorizes every request regardless.
 */
function Guard({ children }: { children: ReactNode }) {
  const { status, mfaRequired, can, noVenueAccess } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    if (status !== "anonymous") return;
    const next = encodeURIComponent(search ? `${pathname}?${search}` : pathname);
    router.replace(mfaRequired ? `/mfa?next=${next}` : `/login?next=${next}`);
  }, [status, mfaRequired, router, pathname, search]);

  if (status !== "authenticated") {
    return (
      <div className="mx-auto max-w-xl p-8">
        <LoadingState label="Checking your session" rows={3} />
      </div>
    );
  }
  if (noVenueAccess) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <div role="alert" data-state="no-venue-access" className="flex flex-col gap-2 rounded-lg border p-8 text-center">
          <h2 className="text-base font-semibold">No venue access</h2>
          <p className="text-sm text-foreground-muted">Your account is signed in but has no venue assigned. Ask a venue owner to grant you access, then sign in again.</p>
        </div>
      </div>
    );
  }
  const route = findRoute(pathname);
  return <AppShell>{can(route?.permission) ? children : <ForbiddenState />}</AppShell>;
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Guard>{children}</Guard>
    </Suspense>
  );
}
