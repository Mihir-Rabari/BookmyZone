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

const schema = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6 digit code") });
type Values = z.infer<typeof schema>;

export function MfaForm() {
  const router = useRouter();
  const qc = useQueryClient();
  const next = safeNext(useSearchParams().get("next"));
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { code: "" } });

  const onSubmit = form.handleSubmit(async ({ code }) => {
    setFormError(null);
    try {
      const session = await getApiClient().auth.verifyMfa({ code });
      qc.setQueryData(queryKeys.session, { kind: "authenticated", session });
      router.replace(next);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors?.code) form.setError("code", { message: e.fieldErrors.code[0] });
      // Better Auth answers a wrong code with 401 INVALID_CODE: the person is still signed in and can retry.
      else if (e instanceof ApiError && e.code === "INVALID_CODE") form.setError("code", { message: "That code is not correct. Try the current code from your authenticator app." });
      else if (e instanceof ApiError && e.status === 401) router.replace("/login");
      else setFormError(describeError(e).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {formError ? (
        <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{formError}</p>
      ) : null}
      <FormField label="Authentication code" help="Enter the 6 digit code from your authenticator app." error={form.formState.errors.code?.message} required>
        <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} {...form.register("code")} />
      </FormField>
      <Button icon="shield" type="submit" loading={form.formState.isSubmitting}>Verify</Button>
    </form>
  );
}
