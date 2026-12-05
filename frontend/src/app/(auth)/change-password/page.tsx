import { AuthCard } from "@/features/auth/auth-card";
import { ChangePasswordForm } from "@/features/auth/change-password-form";

export const metadata = { title: "Change password" };

export default function ChangePasswordPage() {
  return (
    <AuthCard title="Choose a new password" description="Your password was issued by an administrator. Replace it to continue.">
      <ChangePasswordForm />
    </AuthCard>
  );
}
