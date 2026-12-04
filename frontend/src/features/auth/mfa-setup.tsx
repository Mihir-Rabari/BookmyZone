"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { MfaEnrollment } from "@/features/auth/mfa-enrollment";
import { useSession } from "@/lib/auth/session";
import { safeNext } from "@/lib/auth/safe-next";

/**
 * First sign in of an account without an authenticator: enroll, then continue to where the person was going.
 * The form is shown only while the backend says enrollment is pending for this browser (`/me` answers 401 MFA_REQUIRED
 * with reason enrollment_required, which needs a password sign in first). Everyone else leaves:
 * - an authenticated session already has an enrolled, verified authenticator, so enrolling again would replace its secret;
 * - a signed out visitor, or an enrolled user who has not entered a code yet, has nothing to enroll and goes to sign in.
 */
export function MfaSetup() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const { status, mfaEnrollment } = useSession();
  const leave = status === "authenticated" ? next : status === "anonymous" && !mfaEnrollment ? `/login?next=${encodeURIComponent(next)}` : null;
  useEffect(() => {
    if (leave) router.replace(leave);
  }, [leave, router]);
  if (status === "loading" || leave) return null;
  return <MfaEnrollment onEnrolled={() => router.replace(next)} />;
}
