"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { MfaEnrollment } from "@/features/auth/mfa-enrollment";
import { safeNext } from "@/lib/auth/safe-next";

/** First sign in of an account without an authenticator: enroll, then continue to where the person was going. */
export function MfaSetup() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  return <MfaEnrollment onEnrolled={() => router.replace(next)} />;
}
