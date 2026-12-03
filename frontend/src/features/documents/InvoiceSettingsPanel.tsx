"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { ApiError, describeError } from "@/lib/api";
import type { InvoiceSettings } from "@/lib/api/schemas";
import { useInvoiceSettings, useUpdateInvoiceSettings } from "./hooks";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** `1800` basis points shown as `18` percent, and back. Returns null for an empty field and undefined for invalid input. */
export const bpsFromPercent = (v: string): number | null | undefined => {
  const t = v.trim();
  if (t === "") return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return undefined;
  const bps = Math.round(Number(t) * 100);
  return bps >= 0 && bps <= 10000 ? bps : undefined;
};
export const percentFromBps = (bps: number | null) => (bps === null ? "" : String(bps / 100));

function SettingsForm({ settings }: { settings: InvoiceSettings }) {
  const { toast } = useToast();
  const update = useUpdateInvoiceSettings();
  const [tax, setTax] = useState(percentFromBps(settings.taxRateBps));
  const [reg, setReg] = useState(settings.taxRegistrationNumber ?? "");
  const [month, setMonth] = useState(String(settings.yearStartMonth));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const bps = bpsFromPercent(tax);
    const next: Record<string, string> = {};
    if (bps === undefined) next.taxRateBps = "Enter a percentage from 0 to 100 with at most 2 decimals, or leave empty for no tax";
    const m = Number(month);
    if (!Number.isInteger(m) || m < 1 || m > 12) next.yearStartMonth = "Choose a month";
    setErrors(next);
    if (Object.keys(next).length) return;
    try {
      await update.mutateAsync({ expectedVersion: settings.version, input: { taxRateBps: bps as number | null, taxRegistrationNumber: reg.trim() || null, yearStartMonth: m } });
      toast({ tone: "success", title: "Invoice settings saved", description: "They apply to documents issued from now on." });
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) setErrors(Object.fromEntries(Object.entries(err.fieldErrors).map(([k, v]) => [k, v[0]])));
      setFormError(describeError(err).message);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex max-w-xl flex-col gap-3">
      {formError ? <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{formError}</p> : null}
      <FormField label="Tax rate (%)" error={errors.taxRateBps} help="Leave empty when no tax is charged. Applies to documents issued afterwards.">
        <Input inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} />
      </FormField>
      <FormField label="Tax registration number" error={errors.taxRegistrationNumber}>
        <Input value={reg} onChange={(e) => setReg(e.target.value)} />
      </FormField>
      <FormField label="Invoice year starts in" error={errors.yearStartMonth} help="Document numbers restart in this month.">
        <Select options={MONTHS.map((n, i) => ({ value: String(i + 1), label: n }))} value={month} onValueChange={setMonth} />
      </FormField>
      <div><Button type="submit" loading={update.isPending}>Save invoice settings</Button></div>
    </form>
  );
}

export function InvoiceSettingsPanel() {
  const q = useInvoiceSettings();
  return (
    <section aria-label="Invoice settings" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Invoice settings</h3>
      {q.isPending ? <LoadingState label="Loading invoice settings" rows={2} /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : <SettingsForm key={q.data.version} settings={q.data} />}
    </section>
  );
}
