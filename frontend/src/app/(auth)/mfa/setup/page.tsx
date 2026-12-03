import { Suspense } from "react";
import { AuthCard } from "@/features/auth/auth-card";
import { MfaSetup } from "@/features/auth/mfa-setup";

export const metadata = { title: "Set up your authenticator" };

export default function MfaSetupPage() {
  return (
    <AuthCard title="Set up your authenticator" description="Administrators must use an authenticator app. Set it up once to continue.">
      <Suspense fallback={null}>
        <MfaSetup />
      </Suspense>
    </AuthCard>
  );
}
