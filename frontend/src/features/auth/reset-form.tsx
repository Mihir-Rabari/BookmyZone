"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ApiError, describeError, getApiClient } from "@/lib/api";

const requestSchema = z.object({ email: z.string().min(1, "Enter your email").email("Enter a valid email") });
const confirmSchema = z
  .object({
    password: z.string().min(8, "Use at least 8 characters"),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "Passwords do not match" });

const BANNER_CLASS = {
  danger: "border-tone-danger-border bg-tone-danger-bg text-tone-danger-fg",
  success: "border-tone-success-border bg-tone-success-bg text-tone-success-fg",
} as const;

const Banner = ({ tone, children }: { tone: "danger" | "success"; children: string }) => (
  <p role={tone === "danger" ? "alert" : "status"} className={`rounded-md border p-3 text-sm ${BANNER_CLASS[tone]}`}>
    {children}
  </p>
);

function RequestForm() {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof requestSchema>>({ resolver: zodResolver(requestSchema), defaultValues: { email: "" } });
  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await getApiClient().auth.requestPasswordReset(v);
      setDone(true);
    } catch (e) {
      setError(describeError(e).message);
    }
  });
  if (done) return <Banner tone="success">If that email belongs to an admin account, a reset link has been sent.</Banner>;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <p className="text-sm text-foreground-muted">Email delivery has not been verified for this installation. If no email arrives, ask an owner to reset your password from Settings.</p>
      <FormField label="Email" error={form.formState.errors.email?.message} required>
        <Input type="email" autoComplete="username" {...form.register("email")} />
      </FormField>
      <Button icon="send" type="submit" loading={form.formState.isSubmitting}>Send reset link</Button>
    </form>
  );
}

function ConfirmForm({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof confirmSchema>>({ resolver: zodResolver(confirmSchema), defaultValues: { password: "", confirm: "" } });
  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await getApiClient().auth.confirmPasswordReset({ token, password: v.password });
      setDone(true);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors?.password) form.setError("password", { message: e.fieldErrors.password[0] });
      else setError(describeError(e).message);
    }
  });
  if (done) {
    return (
      <div className="flex flex-col gap-3">
        <Banner tone="success">Your password was updated.</Banner>
        <a href="/login" className="text-sm text-primary-text underline-offset-4 hover:underline">Back to sign in</a>
      </div>
    );
  }
  const { errors } = form.formState;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <FormField label="New password" error={errors.password?.message} required>
        <Input type="password" autoComplete="new-password" {...form.register("password")} />
      </FormField>
      <FormField label="Confirm password" error={errors.confirm?.message} required>
        <Input type="password" autoComplete="new-password" {...form.register("confirm")} />
      </FormField>
      <Button icon="save" type="submit" loading={form.formState.isSubmitting}>Update password</Button>
    </form>
  );
}

export function ResetForm() {
  const token = useSearchParams().get("token");
  return token ? <ConfirmForm token={token} /> : <RequestForm />;
}
