"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, type ReactNode } from "react";
import { FastShell } from "@/features/fast/FastShell";
import { ForbiddenState, LoadingState } from "@/components/ui/states";
import { StepUpDialog } from "@/features/auth/step-up-dialog";
import { useSession } from "@/lib/auth/session";

/** /fast: the phone-first console. Same sign-in and permissions as the admin app, its own compact shell. */
function Guard({ children }: { children: ReactNode }) {
  const { status, mfaRequired, mfaEnrollment, can, noVenueAccess, session } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const mustChangePassword = session?.mustChangePassword === true;

  useEffect(() => {
    if (status !== "anonymous") return;
    const next = encodeURIComponent(search ? `${pathname}?${search}` : pathname);
    router.replace(mfaEnrollment ? `/mfa/setup?next=${next}` : mfaRequired ? `/mfa?next=${next}` : `/login?next=${next}`);
  }, [status, mfaRequired, mfaEnrollment, router, pathname, search]);
  useEffect(() => {
    if (status === "authenticated" && mustChangePassword) router.replace("/change-password?next=%2Ffast");
  }, [status, mustChangePassword, router]);

  if (status !== "authenticated" || mustChangePassword) {
    return (
      <div className="mx-auto max-w-md p-6">
        <LoadingState label="Checking your session" rows={3} />
      </div>
    );
  }
  if (noVenueAccess) return <ForbiddenState />;
  return (
    <FastShell>
      {can("operations.manage") ? children : <ForbiddenState />}
      <StepUpDialog />
    </FastShell>
  );
}

export default function FastLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Guard>{children}</Guard>
    </Suspense>
  );
}
