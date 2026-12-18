"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ApiError, describeError, getApiClient } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { useSession } from "@/lib/auth/session";
import { safeNext } from "@/lib/auth/safe-next";

/** The backend enforces at least 12 characters (Better Auth minPasswordLength). */
export const MIN_PASSWORD_LENGTH = 12;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter the temporary password"),
    newPassword: z.string().min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`).max(128, "Use at most 128 characters"),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, { path: ["confirm"], message: "Passwords do not match" })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ["newPassword"], message: "Choose a password different from the temporary one" });
type Values = z.infer<typeof changePasswordSchema>;

/** Forced change-password screen, shown while the account still has an admin-issued temporary password. */
export function ChangePasswordForm() {
  const router = useRouter();
  const qc = useQueryClient();
  const { status, session, logout } = useSession();
  const [formError, setFormError] = useState<string | null>(null);
  // Where to go afterwards: the page that sent the person here (the phone console passes /fast), otherwise the admin home.
  const nextTarget = () => safeNext(new URLSearchParams(window.location.search).get("next"), "/");
  const form = useForm<Values>({ resolver: zodResolver(changePasswordSchema), defaultValues: { currentPassword: "", newPassword: "", confirm: "" } });
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    if (status === "anonymous") router.replace("/login");
  }, [status, router]);

  const onSubmit = form.handleSubmit(async (v) => {
    setFormError(null);
    try {
      await getApiClient().auth.changePassword({ currentPassword: v.currentPassword, newPassword: v.newPassword });
      // Other sessions were revoked server side; reload this one so the gate is gone and venues load.
      await qc.invalidateQueries({ queryKey: queryKeys.session });
      router.replace(nextTarget());
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [field, msgs] of Object.entries(e.fieldErrors)) {
          if (field === "currentPassword" || field === "newPassword") form.setError(field, { message: msgs[0] });
        }
      }
      setFormError(describeError(e).message);
    }
  });

  if (status === "authenticated" && session?.mustChangePassword !== true) {
    return (
      <p role="status" className="text-sm text-foreground-muted">
        Your password does not need to be changed. <button type="button" onClick={() => router.replace(nextTarget())} className="text-primary-text underline-offset-4 hover:underline">Continue</button>
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Change password">
      {formError ? (
        <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{formError}</p>
      ) : null}
      <FormField label="Temporary password" error={errors.currentPassword?.message} required>
        <Input type="password" autoComplete="current-password" {...form.register("currentPassword")} />
      </FormField>
      <FormField label="New password" error={errors.newPassword?.message} help={`At least ${MIN_PASSWORD_LENGTH} characters.`} required>
        <Input type="password" autoComplete="new-password" {...form.register("newPassword")} />
      </FormField>
      <FormField label="Confirm new password" error={errors.confirm?.message} required>
        <Input type="password" autoComplete="new-password" {...form.register("confirm")} />
      </FormField>
      <Button icon="key" type="submit" loading={isSubmitting}>Change password</Button>
      <Button icon="logout" type="button" variant="secondary" onClick={() => void logout().catch(() => undefined)}>Sign out</Button>
    </form>
  );
}
