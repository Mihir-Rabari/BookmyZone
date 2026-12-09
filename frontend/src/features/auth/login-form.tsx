"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ApiError, describeError, getApiClient } from "@/lib/api";
import { safeNext } from "@/lib/auth/safe-next";
import { queryKeys } from "@/lib/query/keys";

const schema = z.object({
  email: z.string().min(1, "Enter your email").email("Enter a valid email"),
  password: z.string().min(1, "Enter your password"),
});
type Values = z.infer<typeof schema>;

export function LoginForm() {
  const router = useRouter();
  const qc = useQueryClient();
  const next = safeNext(useSearchParams().get("next"));
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await getApiClient().auth.login(values);
      if (result.status === "mfa_required") {
        qc.setQueryData(queryKeys.session, { kind: "anonymous", mfaRequired: true });
        router.replace(`/mfa?next=${encodeURIComponent(next)}`);
        return;
      }
      if (result.status === "mfa_enrollment_required") {
        qc.setQueryData(queryKeys.session, { kind: "anonymous", mfaRequired: true, mfaEnrollment: true });
        router.replace(`/mfa/setup?next=${encodeURIComponent(next)}`);
        return;
      }
      qc.setQueryData(queryKeys.session, { kind: "authenticated", session: result.session });
      router.replace(next);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [field, msgs] of Object.entries(e.fieldErrors)) {
          if (field === "email" || field === "password") form.setError(field, { message: msgs[0] });
        }
      }
      setFormError(
        e instanceof ApiError && e.status === 401 ? "The email or password is not correct." : describeError(e).message,
      );
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {formError ? (
        <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
          {formError}
        </p>
      ) : null}
      <FormField label="Email" error={errors.email?.message} required>
        <Input type="email" autoComplete="username" {...form.register("email")} />
      </FormField>
      <FormField label="Password" error={errors.password?.message} required>
        <Input type="password" autoComplete="current-password" {...form.register("password")} />
      </FormField>
      <Button icon="signIn" type="submit" loading={isSubmitting}>Sign in</Button>
      <a href="/reset-password" className="text-center text-sm text-primary-text underline-offset-4 hover:underline">
        Forgot your password?
      </a>
    </form>
  );
}
