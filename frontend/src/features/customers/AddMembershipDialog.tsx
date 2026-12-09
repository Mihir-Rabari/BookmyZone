"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { describeError } from "@/lib/api";
import type { PaymentMethod } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";
import { useResourceList } from "@/lib/query/hooks";
import { usePaymentMethods } from "../bookings/hooks";
import { useAddMembership } from "./hooks";
import { membershipMethodOptions } from "./membership-methods";

const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/** Sells an additional membership term to a customer. Pricing and eligibility are decided by the server. */
export function AddMembershipDialog({
  customerId,
  open,
  onOpenChange,
  onAdded,
}: {
  customerId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onAdded: (planName: string, awaitingUtr: boolean) => void;
}) {
  const plans = useResourceList("membership-plans", { status: "active", limit: 100 });
  const add = useAddMembership(customerId);
  const methodOptions = membershipMethodOptions(usePaymentMethods());
  const [planId, setPlanId] = useState("");
  const [start, setStart] = useState(localNow);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [errors, setErrors] = useState<{ plan?: string; start?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!planId) next.plan = "Choose a plan";
    if (!start || Number.isNaN(new Date(start).getTime())) next.start = "Choose a start date and time";
    setErrors(next);
    if (next.plan || next.start) return;
    setFormError(null);
    try {
      const m = await add.mutateAsync({ planVersionId: planId, startAt: new Date(start).toISOString(), paymentMethod: method });
      onAdded(m.planName, m.status === "pending_confirmation");
    } catch (err) {
      setFormError(describeError(err).message);
    }
  };

  const options = (plans.data?.items ?? []).map((p) => ({ value: p.id, label: `${p.name} (${formatMoney(p.price)}, ${p.validityDays} days)` }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Add membership" description="Starts a new term on the chosen plan. Payment is recorded with the method below.">
        <form onSubmit={submit} noValidate className="flex flex-col gap-4 pt-4">
          {plans.isError ? <p role="alert" className="text-sm text-tone-danger-fg">{describeError(plans.error).message}</p> : null}
          {formError ? <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{formError}</p> : null}
          <FormField label="Plan" error={errors.plan} required>
            <Select options={options} value={planId} onValueChange={setPlanId} placeholder={plans.isPending ? "Loading plans" : "Choose a plan"} />
          </FormField>
          <FormField label="Start" error={errors.start} required>
            <Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </FormField>
          <FormField label="Payment method" help={method === "upi" ? "The membership stays unusable until you confirm the UTR." : undefined}>
            <Select options={methodOptions} value={method} onValueChange={(v) => setMethod(v as PaymentMethod)} />
          </FormField>
          <DialogFooter>
            <Button icon="add" type="submit" loading={add.isPending}>Add membership</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
