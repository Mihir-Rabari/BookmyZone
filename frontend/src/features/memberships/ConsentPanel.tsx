"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Label } from "@/components/ui/label";
import type { CustomerMembership } from "@/lib/api/schemas";

const CONSENT = {
  none: { label: "No autopay consent", tone: "neutral" as const, text: "Renewal is not charged automatically. The customer must pay each renewal." },
  granted: { label: "Autopay consent granted", tone: "success" as const, text: "The customer explicitly agreed that renewals of this plan may be charged automatically." },
  revoked: { label: "Autopay consent revoked", tone: "warning" as const, text: "The customer withdrew consent. No automatic charges will be made." },
};

/** Shows the autopay consent state and lets an admin record or revoke it with an explicit confirmation. */
export function ConsentPanel({
  membership,
  busy,
  onChange,
}: {
  membership: Pick<CustomerMembership, "autopayConsent" | "planName">;
  busy?: boolean;
  onChange: (granted: boolean) => void;
}) {
  const [open, setOpen] = useState<"grant" | "revoke" | null>(null);
  const [agreed, setAgreed] = useState(false);
  const c = CONSENT[membership.autopayConsent];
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
      <div className="flex gap-2">
        {membership.autopayConsent !== "granted" ? (
          <Button variant="secondary" size="sm" loading={busy} onClick={() => { setAgreed(false); setOpen("grant"); }}>
            Record consent
          </Button>
        ) : (
          <Button variant="secondary" size="sm" loading={busy} onClick={() => setOpen("revoke")}>
            Revoke consent
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={open === "grant"}
        onOpenChange={(o) => !o && setOpen(null)}
        title="Record autopay consent"
        description={`Autopay for ${membership.planName} may only be enabled with the customer's explicit agreement.`}
        confirmLabel="Record consent"
        loading={busy}
        onConfirm={() => {
          if (!agreed) return;
          onChange(true);
          setOpen(null);
        }}
      >
        <div className="flex items-start gap-2">
          <Checkbox id="consent-agree" checked={agreed} onCheckedChange={(v) => setAgreed(v === true)} />
          <Label htmlFor="consent-agree" className="font-normal">
            The customer has explicitly agreed to automatic renewal charges for this plan.
          </Label>
        </div>
        {!agreed ? <p className="text-xs text-foreground-muted">Tick the box to confirm before recording.</p> : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={open === "revoke"}
        onOpenChange={(o) => !o && setOpen(null)}
        title="Revoke autopay consent"
        description="Automatic renewal charges will stop. The membership stays active until the end of its term."
        confirmLabel="Revoke consent"
        destructive
        loading={busy}
        onConfirm={() => {
          onChange(false);
          setOpen(null);
        }}
      />
    </section>
  );
}
