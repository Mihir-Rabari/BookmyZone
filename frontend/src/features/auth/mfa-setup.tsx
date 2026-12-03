"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { MfaEnrollment } from "@/features/auth/mfa-enrollment";
import { useSession } from "@/lib/auth/session";
import { safeNext } from "@/lib/auth/safe-next";

/**
 * First sign in of an account without an authenticator: enroll, then continue to where the person was going.
 * An authenticated session means an authenticator is already enrolled and verified (the backend only reports
 * `mfaVerified` once `twoFactorEnabled` is true), so enrolling again would replace its secret: leave instead.
 */
export function MfaSetup() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const { status } = useSession();
  useEffect(() => {
    if (status === "authenticated") router.replace(next);
  }, [status, next, router]);
  if (status === "authenticated") return null;
  return <MfaEnrollment onEnrolled={() => router.replace(next)} />;
}
