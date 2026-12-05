import { Suspense } from "react";
import { AuthCard } from "@/features/auth/auth-card";
import { MfaForm } from "@/features/auth/mfa-form";

export const metadata = { title: "Verify your identity" };

export default function MfaPage() {
  return (
    <AuthCard title="Verify your identity" description="Multi-factor verification is required for administrators.">
      <Suspense fallback={null}>
        <MfaForm />
      </Suspense>
    </AuthCard>
  );
}
