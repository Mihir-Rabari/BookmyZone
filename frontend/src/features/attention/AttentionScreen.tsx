"use client";

import Link from "next/link";
import { useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FilterBar } from "@/components/ui/filter-bar";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import type { AttentionCase } from "@/lib/api/schemas";
import { useAttentionCases } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { ConfirmPaymentDialog } from "@/features/bookings/ConfirmPaymentDialog";
import { ConfirmMembershipUpiDialog } from "@/features/memberships/ConfirmMembershipUpiDialog";
import { ResolveDialog } from "./ResolveDialog";
import { CollectDueDialog } from "./CollectDueDialog";

const ALL = "all";
export const KIND_LABEL: Record<AttentionCase["kind"], string> = {
  missed_check_in: "Missed check-in",
  late_arrival: "Late arrival",
  overrun: "Overrun",
  payment_mismatch: "Payment mismatch",
  payment_confirmation: "Payment to confirm",
  dues: "Dues",
  job_dead: "Background job failed",
  membership_upi_unconfirmed: "Membership UPI not confirmed",
  membership_expiring: "Membership expiring",
  payment_for_released_booking: "Payment for a released booking",
  other: "Needs attention",
};

export function AttentionScreen() {
  const venue = useVenue();
  const { can } = useSession();
  const [f, setF, reset] = useUrlState({ state: "open", kind: ALL, case: "" });
  const list = useAttentionCases({ limit: 50, state: f.state === ALL ? undefined : f.state, kind: f.kind === ALL ? undefined : f.kind });
  const [resolving, setResolving] = useState<AttentionCase | null>(null);
  const items = list.data?.items ?? [];
  const deepLinked = items.find((i) => i.id === f.case) ?? null;
  const [collecting, setCollecting] = useState<AttentionCase | null>(null);
  const [confirming, setConfirming] = useState<AttentionCase | null>(null);
  const [confirmingUtr, setConfirmingUtr] = useState<string | null>(null);
  const active = resolving ?? null;

  let body;
  if (!can("operations.manage")) body = <ForbiddenState />;
  else if (list.isPending) body = <LoadingState label="Loading attention cases" />;
  else if (list.error) body = <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  else if (items.length === 0)
    body = <EmptyState icon="success" title={f.state === "open" && f.kind === ALL ? "Nothing needs attention" : "No cases match these filters"} description={f.state === "open" ? "Missed check-ins, late arrivals, overruns, UPI payments to confirm, payment mismatches and dues appear here." : "Change the filters to see other cases."} />;
  else
    body = (
      <ul className="flex flex-col gap-3" aria-label="Attention cases">
        {items.map((c) => (
          <li key={c.id}>
            <Card className="flex flex-col gap-3 p-4" id={`case-${c.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-medium">
                    {KIND_LABEL[c.kind]}: {c.customerName}
                  </h2>
                  <p className="text-sm text-foreground-muted">
                    {c.stationName ?? "No station"}, opened {formatInstant(c.openedAt, venue.timezone)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <StatusBadge kind="attention" value={c.state} />
                  {c.allocationReleased ? <Badge tone="warning">Allocation released</Badge> : null}
                </div>
              </div>
              <p className="text-sm">{c.summary}</p>
              {c.kind === "missed_check_in" || c.kind === "late_arrival" ? (
                <p className="text-xs text-foreground-muted">
                  Shift allowance remaining: {c.shiftAllowanceRemaining} of 1. Payment state is kept separate from the released allocation; open the booking to review payments.
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {c.state === "open" && c.kind === "membership_upi_unconfirmed" && c.membershipId ? (
                  <Button icon="confirm" size="sm" onClick={() => setConfirmingUtr(c.membershipId!)}>
                    Confirm UTR
                  </Button>
                ) : c.state === "open" && c.kind === "membership_expiring" ? null : c.state === "open" && c.kind === "payment_confirmation" && c.bookingId ? (
                  <Button icon="confirm" size="sm" onClick={() => setConfirming(c)}>
                    Confirm payment
                  </Button>
                ) : c.state === "open" && c.kind === "dues" && c.bookingId ? (
                  <Button icon="collect" size="sm" onClick={() => setCollecting(c)}>
                    Mark collected
                  </Button>
                ) : c.state === "open" ? (
                  <Button icon="confirm" size="sm" onClick={() => setResolving(c)}>
                    Resolve
                  </Button>
                ) : null}
                {c.membershipId ? (
                  <Link className="inline-flex h-[var(--cmp-button-height-sm)] items-center px-3 text-xs text-primary-text underline-offset-4 hover:underline" href={`/memberships/${c.membershipId}`}>
                    Open membership
                  </Link>
                ) : null}
                {c.bookingId ? (
                  <Link className="inline-flex h-[var(--cmp-button-height-sm)] items-center px-3 text-xs text-primary-text underline-offset-4 hover:underline" href={`/bookings/${c.bookingId}`}>
                    Open booking
                  </Link>
                ) : null}
              </div>
            </Card>
          </li>
        ))}
      </ul>
    );

  return (
    <ScreenFrame path="/attention">
      <div className="flex flex-col gap-4">
        <FilterBar onReset={reset}>
          <div className="flex min-w-40 flex-col gap-1.5">
            <Label htmlFor="at-state">State</Label>
            <Select id="at-state" value={f.state} onValueChange={(v) => setF({ state: v })} options={[{ value: "open", label: "Open" }, { value: "resolved", label: "Resolved" }, { value: ALL, label: "All" }]} />
          </div>
          <div className="flex min-w-48 flex-col gap-1.5">
            <Label htmlFor="at-kind">Type</Label>
            <Select id="at-kind" value={f.kind} onValueChange={(v) => setF({ kind: v })} options={[{ value: ALL, label: "All types" }, ...Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))]} />
          </div>
        </FilterBar>
        {body}
      </div>
      {confirmingUtr ? <ConfirmMembershipUpiDialog membershipId={confirmingUtr} open onOpenChange={(o) => !o && setConfirmingUtr(null)} /> : null}
      {confirming?.bookingId ? <ConfirmPaymentDialog bookingId={confirming.bookingId} open onOpenChange={(o) => !o && setConfirming(null)} /> : null}
      {collecting?.bookingId ? <CollectDueDialog item={collecting} bookingId={collecting.bookingId} onOpenChange={(o) => !o && setCollecting(null)} /> : null}
      {active ? <ResolveDialog item={active} open onOpenChange={(o) => !o && setResolving(null)} /> : null}
      {!active && deepLinked && deepLinked.state === "open" ? <ResolveDialog item={deepLinked} open onOpenChange={(o) => !o && setF({ case: "" })} /> : null}
    </ScreenFrame>
  );
}
