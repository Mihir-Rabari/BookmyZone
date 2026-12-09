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
import { ACCOUNTANT_NOTICE, percentFromBps, validateTax, type TaxDraft } from "./tax-model";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function SettingsForm({ settings }: { settings: InvoiceSettings }) {
  const { toast } = useToast();
  const update = useUpdateInvoiceSettings();
  const [draft, setDraft] = useState<TaxDraft>({
    rate: percentFromBps(settings.taxRateBps),
    gstin: settings.taxRegistrationNumber ?? "",
    taxPlaceOfSupply: settings.taxPlaceOfSupply ?? "",
    taxHsnSac: settings.taxHsnSac ?? "",
    taxHsnSacMembership: settings.taxHsnSacMembership ?? "",
  });
  const set = <K extends keyof TaxDraft>(k: K, v: TaxDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const [month, setMonth] = useState(String(settings.yearStartMonth));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const { errors: taxErrors, values } = validateTax(draft);
    const next: Record<string, string> = { ...taxErrors };
    const m = Number(month);
    if (!Number.isInteger(m) || m < 1 || m > 12) next.yearStartMonth = "Choose a month";
    setErrors(next);
    if (Object.keys(next).length || !values) return;
    try {
      await update.mutateAsync({ expectedVersion: settings.version, input: { ...values, yearStartMonth: m } });
      toast({ tone: "success", title: "Invoice settings saved", description: "They apply to documents issued from now on." });
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) setErrors(Object.fromEntries(Object.entries(err.fieldErrors).map(([k, v]) => [k, v[0]])));
      setFormError(describeError(err).message);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex max-w-xl flex-col gap-3">
      {formError ? <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{formError}</p> : null}
      <p role="note" data-testid="accountant-notice" className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">{ACCOUNTANT_NOTICE}</p>
      {settings.taxWarnings.length > 0 ? (
        <div role="alert" data-testid="tax-warnings" className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">
          <p className="font-semibold">Verify with your accountant before issuing documents. The saved tax setup is incomplete:</p>
          <ul className="list-disc pl-5">{settings.taxWarnings.map((w) => <li key={w}>{w}</li>)}</ul>
          <p>Documents are still issued, without the missing fields.</p>
        </div>
      ) : null}
      <p className="text-xs text-foreground-muted">Leave the tax rate empty when no tax is charged. No rate is assumed. Prices are tax inclusive: tax exclusive pricing is not supported yet.</p>
      <FormField label="Tax rate (%)" error={errors.taxRateBps} help="Entered by you. There is no default.">
        <Input inputMode="decimal" value={draft.rate} onChange={(e) => set("rate", e.target.value)} />
      </FormField>
      <FormField label="GSTIN" error={errors.taxRegistrationNumber} help="Printed on documents only when a rate is set.">
        <Input value={draft.gstin} onChange={(e) => set("gstin", e.target.value)} autoCapitalize="characters" />
      </FormField>
      <FormField label="Place of supply" error={errors.taxPlaceOfSupply} help="Two digit GST state code. Printed on documents.">
        <Input inputMode="numeric" value={draft.taxPlaceOfSupply} onChange={(e) => set("taxPlaceOfSupply", e.target.value)} />
      </FormField>
      <FormField label="HSN or SAC code" error={errors.taxHsnSac} help="4 to 8 digits. Printed on lines.">
        <Input inputMode="numeric" value={draft.taxHsnSac} onChange={(e) => set("taxHsnSac", e.target.value)} />
      </FormField>
      <FormField label="HSN or SAC code for memberships (optional)" error={errors.taxHsnSacMembership} help="Use only when membership lines need a different code.">
        <Input inputMode="numeric" value={draft.taxHsnSacMembership} onChange={(e) => set("taxHsnSacMembership", e.target.value)} />
      </FormField>
      <FormField label="Invoice year starts in" error={errors.yearStartMonth} help="Invoice, receipt and credit note numbers are issued per venue in a sequence for each financial year, restart in this month, and are never edited or reused after issue.">
        <Select options={MONTHS.map((n, i) => ({ value: String(i + 1), label: n }))} value={month} onValueChange={setMonth} />
      </FormField>
      <div><Button icon="save" type="submit" loading={update.isPending}>Save invoice settings</Button></div>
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
