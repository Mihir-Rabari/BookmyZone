"use client";

import Link from "next/link";
import { useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { useToast } from "@/components/ui/toast";
import { describeError } from "@/lib/api";
import { useVenue } from "@/lib/auth/session";
import { formatDuration, formatInstant } from "@/lib/formatting";
import { useResource } from "@/lib/query/hooks";
import { AutopayPanel } from "@/features/documents/AutopayPanel";
import { ConsentPanel } from "./ConsentPanel";
import { useMembership, useMembershipActions } from "./hooks";

/** One customer membership term: usage, renewal and autopay consent. */
export function MembershipDetailScreen({ id }: { id: string }) {
  const venue = useVenue();
  const { toast } = useToast();
  const q = useMembership(id);
  const m = q.data;
  const customer = useResource("customers", m?.customerId);
  const actions = useMembershipActions();
  const [confirm, setConfirm] = useState<"renew" | "cancel" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>, success: string) => {
    setActionError(null);
    try {
      await fn();
      toast({ title: success, tone: "success" });
    } catch (e) {
      setActionError(describeError(e).message);
    }
  };

  return (
    <ScreenFrame key={id} path="/memberships" title="Membership details">
      {q.isPending ? <LoadingState label="Loading membership" /> : null}
      {q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
      {m ? (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold">{m.planName}</h2>
                <p className="text-sm text-foreground-muted">
                  Customer:{" "}
                  <Link className="text-primary-text underline-offset-4 hover:underline" href={`/customers/${m.customerId}`}>
                    {customer.data?.name ?? m.customerId}
                  </Link>
                </p>
              </div>
              <StatusBadge kind="membership" value={m.status} />
            </div>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div><dt className="text-foreground-muted">Starts</dt><dd>{formatInstant(m.startAt, venue.timezone)}</dd></div>
              <div><dt className="text-foreground-muted">Ends</dt><dd>{m.endAt ? formatInstant(m.endAt, venue.timezone) : "No end date"}</dd></div>
              <div><dt className="text-foreground-muted">Plan version</dt><dd>{m.planVersionId}</dd></div>
              {m.renewalCancelled === undefined ? null : <div><dt className="text-foreground-muted">Renewal</dt><dd>{m.renewalCancelled ? "Renewal cancelled" : "Renewal allowed"}</dd></div>}
            </dl>
          </Card>
          {m.includedMinutes === undefined || m.redeemedMinutes === undefined ? null : (
            <div className="grid gap-3 sm:grid-cols-3">
              <StatCard label="Included" value={formatDuration(m.includedMinutes)} icon="clock" />
              <StatCard label="Redeemed" value={formatDuration(m.redeemedMinutes)} icon="sessions" />
              <StatCard label="Remaining" value={formatDuration(Math.max(0, m.includedMinutes - m.redeemedMinutes))} icon="memberships" />
            </div>
          )}
          {actionError ? <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{actionError}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setConfirm("renew")} loading={actions.renew.isPending}>Renew membership</Button>
            <Button variant="secondary" disabled={m.renewalCancelled} onClick={() => setConfirm("cancel")} loading={actions.cancelRenewal.isPending}>
              {m.renewalCancelled ? "Renewal already cancelled" : "Cancel renewal"}
            </Button>
          </div>
          <ConsentPanel
            membership={m}
            busy={actions.consent.isPending}
            onChange={(granted) => void run(() => actions.consent.mutateAsync({ id: m.id, granted, expectedVersion: m.version }), granted ? "Autopay consent recorded" : "Autopay consent revoked")}
          />
          <AutopayPanel membershipId={m.id} />
          <ConfirmDialog
            open={confirm === "renew"}
            onOpenChange={(o) => !o && setConfirm(null)}
            title="Renew this membership?"
            description="Renewal creates a new term. Autopay is only used when the customer has granted consent."
            confirmLabel="Renew"
            onConfirm={() => { setConfirm(null); void run(() => actions.renew.mutateAsync({ id: m.id, expectedVersion: m.version }), "Membership renewed"); }}
          />
          <ConfirmDialog
            open={confirm === "cancel"}
            onOpenChange={(o) => !o && setConfirm(null)}
            title="Cancel renewal?"
            description="The membership stays active until the end of its term and will not renew."
            confirmLabel="Cancel renewal"
            destructive
            onConfirm={() => { setConfirm(null); void run(() => actions.cancelRenewal.mutateAsync({ id: m.id, expectedVersion: m.version }), "Renewal cancelled"); }}
          />
        </div>
      ) : null}
    </ScreenFrame>
  );
}
