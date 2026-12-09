"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney } from "@/lib/formatting";
import type { CustomerMembership } from "@/lib/api/schemas";
import { AUTOPAY_POLICY, needsFreshConsent, validateConsentDetails, type ConsentDetails } from "./autopay-policy";

const CONSENT = {
  none: { label: "No autopay consent", tone: "neutral" as const, text: "Renewal is not charged automatically. The customer must pay each renewal." },
  granted: { label: "Autopay consent granted", tone: "success" as const, text: "The customer explicitly agreed that renewals of this plan may be charged automatically." },
  revoked: { label: "Autopay consent revoked", tone: "warning" as const, text: "The customer withdrew consent. No automatic charges will be made." },
};

const EMPTY: ConsentDetails = { providerMandateId: "", scope: "", evidenceRef: "" };

/**
 * Autopay consent: shows the state and the U-3 policy, records consent with the provider mandate details the
 * backend requires and an explicit customer agreement, revokes with the same mandate, and asks for fresh
 * consent when the server says the renewal price is higher than the price the customer agreed to.
 */
export function ConsentPanel({
  membership,
  busy,
  onChange,
}: {
  membership: Pick<CustomerMembership, "autopayConsent" | "planName" | "renewalPrice" | "consentedRenewalPrice" | "planRenewable">;
  busy?: boolean;
  onChange: (granted: boolean, details: ConsentDetails) => void;
}) {
  const [mode, setMode] = useState<"grant" | "revoke" | null>(null);
  const [details, setDetails] = useState<ConsentDetails>(EMPTY);
  const [agreed, setAgreed] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<keyof ConsentDetails | "agreed", string>>>({});
  const c = CONSENT[membership.autopayConsent];
  const fresh = needsFreshConsent(membership);

  const open = (m: "grant" | "revoke") => {
    setDetails(EMPTY);
    setAgreed(false);
    setErrors({});
    setMode(m);
  };
  const submit = () => {
    const e: Partial<Record<keyof ConsentDetails | "agreed", string>> = validateConsentDetails(details);
    if (mode === "grant" && !agreed) e.agreed = "Confirm the customer's explicit agreement";
    setErrors(e);
    if (Object.keys(e).length > 0 || !mode) return;
    const out: ConsentDetails = { providerMandateId: details.providerMandateId.trim() };
    if (details.scope?.trim()) out.scope = details.scope.trim();
    if (details.evidenceRef?.trim()) out.evidenceRef = details.evidenceRef.trim();
    if (mode === "grant" && membership.renewalPrice) out.acknowledgedPriceMinor = membership.renewalPrice.amountMinor;
    onChange(mode === "grant", out);
    setMode(null);
  };
  const field = (key: "providerMandateId" | "scope" | "evidenceRef", label: string, help: string, required = false) => (
    <FormField label={label} error={errors[key]} help={help} required={required}>
      <Input value={details[key] ?? ""} onChange={(ev) => setDetails((d) => ({ ...d, [key]: ev.target.value }))} autoComplete="off" />
    </FormField>
  );

  return (
    <section aria-labelledby="consent-heading" className="flex flex-col gap-2 rounded-lg border p-4">
      <h3 id="consent-heading" className="text-base font-semibold">
        Autopay consent
      </h3>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={c.tone} data-testid="consent-status">
          {c.label}
        </Badge>
      </div>
      <p className="text-sm text-foreground-muted">{c.text}</p>
      {fresh ? (
        <p role="alert" data-testid="fresh-consent" className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">
          The renewal price is now {formatMoney(membership.renewalPrice!)}, up from {formatMoney(membership.consentedRenewalPrice!)} that the customer agreed to. The earlier consent does not cover the higher price.
          Show the customer the new price and record fresh consent before the renewal. Recording it again for the same mandate replaces the earlier consent.
        </p>
      ) : null}
      <ul className="list-disc pl-5 text-xs text-foreground-muted" aria-label="Autopay policy">
        {AUTOPAY_POLICY.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {membership.planRenewable === false ? (
        <p role="note" data-testid="not-renewable" className="rounded-md border p-3 text-sm">
          This plan is not renewable, so it cannot be renewed or charged automatically. A consent that is still recorded opens an attention case at renewal time instead of a charge.
        </p>
      ) : null}
      {mode === null ? (
        <div className="flex gap-2">
          {membership.planRenewable !== false && (membership.autopayConsent !== "granted" || fresh) ? (
            <Button icon="shield" variant="secondary" size="sm" loading={busy} onClick={() => open("grant")}>
              {fresh ? "Record fresh consent" : "Record consent"}
            </Button>
          ) : null}
          {membership.autopayConsent === "granted" ? (
            <Button icon="shield" variant="secondary" size="sm" loading={busy} onClick={() => open("revoke")}>
              Revoke consent
            </Button>
          ) : null}
        </div>
      ) : (
        <form
          aria-label={mode === "grant" ? "Record autopay consent" : "Revoke autopay consent"}
          className="flex flex-col gap-3 rounded-md border p-3"
          noValidate
          onSubmit={(ev) => {
            ev.preventDefault();
            submit();
          }}
        >
          <p className="text-sm">
            {mode === "grant"
              ? `Autopay for ${membership.planName} may only be enabled with the customer's explicit agreement.`
              : "Automatic renewal charges will stop. The membership stays active until the end of its term. Enter the mandate that was recorded."}
          </p>
          {mode === "grant" && membership.renewalPrice ? (
            <p className="text-sm" data-testid="consent-price">
              Renewal price the customer is agreeing to: <strong>{formatMoney(membership.renewalPrice)}</strong>. The server refuses the consent if this price has changed.
            </p>
          ) : null}
          {field("providerMandateId", "Provider mandate id", "The mandate id from the payment provider", true)}
          {mode === "grant" ? field("scope", "Scope (optional)", "Defaults to membership renewal") : null}
          {mode === "grant" ? field("evidenceRef", "Evidence reference (optional)", "Where the signed form is kept. Defaults to your administrator account") : null}
          {mode === "grant" ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-start gap-2">
                <Checkbox id="consent-agree" checked={agreed} onCheckedChange={(v) => setAgreed(v === true)} />
                <Label htmlFor="consent-agree" className="font-normal">
                  The customer has explicitly agreed to automatic renewal charges for this plan.
                </Label>
              </div>
              {errors.agreed ? <p role="alert" className="text-xs text-tone-danger-fg">{errors.agreed}</p> : null}
            </div>
          ) : null}
          <div className="flex gap-2">
            <Button icon="shield" type="submit" size="sm" variant={mode === "grant" ? "primary" : "destructive"} loading={busy}>
              {mode === "grant" ? "Record consent" : "Revoke consent"}
            </Button>
            <Button icon="close" type="button" size="sm" variant="secondary" onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
