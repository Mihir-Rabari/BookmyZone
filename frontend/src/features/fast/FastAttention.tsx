"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { ConfirmPaymentDialog } from "@/features/bookings/ConfirmPaymentDialog";
import { CollectDueDialog } from "@/features/attention/CollectDueDialog";
import { KIND_LABEL } from "@/features/attention/AttentionScreen";
import { DismissButton } from "@/features/attention/DismissButton";
import { ResolveDialog } from "@/features/attention/ResolveDialog";
import { ConfirmMembershipUpiDialog } from "@/features/memberships/ConfirmMembershipUpiDialog";
import { useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import type { AttentionCase } from "@/lib/api/schemas";
import { useAttentionCases } from "@/lib/query/hooks";

/** Open cases, oldest first, each with the one action that closes it. */
export function FastAttention() {
  const venue = useVenue();
  const list = useAttentionCases({ state: "open", limit: 50 });
  const [resolving, setResolving] = useState<AttentionCase | null>(null);
  const [collecting, setCollecting] = useState<AttentionCase | null>(null);
  const [confirming, setConfirming] = useState<AttentionCase | null>(null);
  const [confirmingUtr, setConfirmingUtr] = useState<string | null>(null);
  const items = list.data?.items ?? [];

  return (
    <>
      <h1 className="text-page-title">Attention</h1>
      {list.isPending ? (
        <LoadingState label="Loading cases" rows={3} />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon="success" title="All clear" description="Nothing needs your attention right now." />
      ) : (
        <ul aria-label="Attention cases" className="flex flex-col gap-3">
          {items.map((c) => (
            <li key={c.id} className="flex flex-col gap-3 rounded-2xl border border-tone-danger-border/50 bg-surface p-4">
              <div>
                <p className="text-eyebrow text-tone-danger-fg">{KIND_LABEL[c.kind]}</p>
                <h2 className="text-body font-semibold">{c.customerName}{c.stationName ? ` · ${c.stationName}` : ""}</h2>
                <p className="text-caption text-foreground-muted">{formatInstant(c.openedAt, venue.timezone, { timeStyle: "short", dateStyle: "medium" })}</p>
              </div>
              <p className="text-body">{c.summary}</p>
              <div className="flex flex-wrap items-center gap-2">
                {c.kind === "membership_upi_unconfirmed" && c.membershipId ? (
                  <Button icon="confirm" size="lg" onClick={() => setConfirmingUtr(c.membershipId!)}>Confirm UTR</Button>
                ) : c.kind === "membership_expiring" ? null : c.kind === "payment_confirmation" && c.bookingId ? (
                  <Button icon="confirm" size="lg" onClick={() => setConfirming(c)}>Confirm payment</Button>
                ) : c.kind === "dues" && c.bookingId ? (
                  <Button icon="collect" size="lg" onClick={() => setCollecting(c)}>Mark collected</Button>
                ) : c.kind === "overrun" ? (
                  <DismissButton item={c} size="lg" />
                ) : (
                  <Button icon="confirm" size="lg" onClick={() => setResolving(c)}>Resolve</Button>
                )}
                {c.bookingId ? <Link href={`/fast/bookings/${c.bookingId}`} className="px-2 text-caption text-primary-text underline-offset-4 hover:underline">Open booking</Link> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {confirmingUtr ? <ConfirmMembershipUpiDialog membershipId={confirmingUtr} open onOpenChange={(o) => !o && setConfirmingUtr(null)} /> : null}
      {confirming?.bookingId ? <ConfirmPaymentDialog bookingId={confirming.bookingId} open onOpenChange={(o) => !o && setConfirming(null)} /> : null}
      {collecting?.bookingId ? <CollectDueDialog item={collecting} bookingId={collecting.bookingId} onOpenChange={(o) => !o && setCollecting(null)} /> : null}
      {resolving ? <ResolveDialog item={resolving} open onOpenChange={(o) => !o && setResolving(null)} /> : null}
    </>
  );
}
