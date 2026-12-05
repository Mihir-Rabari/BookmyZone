import { Suspense } from "react";
import { AuthCard } from "@/features/auth/auth-card";
import { ResetForm } from "@/features/auth/reset-form";

export const metadata = { title: "Reset password" };

export default function ResetPasswordPage() {
  return (
    <AuthCard title="Reset password" description="Enter your admin email to receive a reset link.">
      <Suspense fallback={null}>
        <ResetForm />
      </Suspense>
    </AuthCard>
  );
}
