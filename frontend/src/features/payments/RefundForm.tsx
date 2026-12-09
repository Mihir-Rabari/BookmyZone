"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { ApiError, describeError } from "@/lib/api";
import { useSession } from "@/lib/auth/session";
import type { Money, Payment } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";
import { queryKeys } from "@/lib/query/keys";
import { useVenueMutation } from "@/lib/query/hooks";
import { minorToMajorInput, parseMajorToMinor } from "./lib";

export const OVERRIDE_REASON_MIN = 10;

/** Append-only refund request. The server enforces limits; this form checks them early. */
export function RefundForm({ payment, remaining }: { payment: Payment; remaining: Money }) {
  const { toast } = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const schema = z.object({
    amount: z.string().superRefine((v, ctx) => {
      const minor = parseMajorToMinor(v);
      if (!minor) ctx.addIssue({ code: "custom", message: "Enter an amount greater than zero, with at most 2 decimals" });
      else if (BigInt(minor) > BigInt(remaining.amountMinor)) ctx.addIssue({ code: "custom", message: `Cannot exceed ${formatMoney(remaining)}` });
    }),
    reason: z.string().trim().min(OVERRIDE_REASON_MIN, `A refund override needs a reason of at least ${OVERRIDE_REASON_MIN} characters`).max(500, "Keep the reason under 500 characters"),
  });
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { amount: minorToMajorInput(remaining), reason: "" } });
  const { session } = useSession();
  const mfaOk = session?.mfaVerified === true;
  const { errors } = form.formState;

  const refund = useVenueMutation({
    intent: `payment.refund.${payment.id}`,
    mutationFn: (c, v: { amountMinor: string; reason: string }) =>
      c.api.payments.refund(c.venueId, payment.id, v, { idempotencyKey: c.idempotencyKey, expectedVersion: payment.version }),
    invalidate: (venueId) => [queryKeys.venue(venueId).payments.all, queryKeys.venue(venueId).refunds.all],
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const rf = await refund.mutateAsync({ amountMinor: parseMajorToMinor(values.amount)!, reason: values.reason.trim() });
      toast({ tone: "success", title: "Refund requested", description: `Status: ${rf.status}. Track progress on the Refunds screen.` });
      form.reset({ amount: "", reason: "" });
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [field, msgs] of Object.entries(e.fieldErrors)) {
          if (field === "amountMinor" || field === "amount") form.setError("amount", { message: msgs[0] });
          if (field === "reason") form.setError("reason", { message: msgs[0] });
        }
      }
      setFormError(describeError(e).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Request refund" className="flex flex-col gap-3 border-t pt-4">
      <h3 className="text-base font-semibold">Request a refund (override)</h3>
      {formError ? (
        <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{formError}</p>
      ) : null}
      <FormField label="Refund amount" help={`Up to ${formatMoney(remaining)}`} error={errors.amount?.message} required>
        <Input inputMode="decimal" autoComplete="off" {...form.register("amount")} />
      </FormField>
      <FormField label="Reason" error={errors.reason?.message} help="Recorded in the audit log." required>
        <Textarea rows={3} {...form.register("reason")} />
      </FormField>
      <p className="text-xs text-foreground-muted">
        A manual refund is an override of the automatic cancellation refund. It is for authorized administrators only, needs a verified authenticator code (MFA step-up) and a reason of at least {OVERRIDE_REASON_MIN} characters. The reason, your account and the source admin override are recorded in the audit log.
      </p>
      {!mfaOk ? <p role="alert" className="text-sm text-tone-warning-fg">Set up multi-factor authentication for your own account before refunding.</p> : null}
      <Button icon="refunds" type="submit" variant="destructive" loading={refund.isPending} disabled={!mfaOk}>Request refund</Button>
    </form>
  );
}
