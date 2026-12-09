"use client";

import Link from "next/link";
import { useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { useToast } from "@/components/ui/toast";
import { describeError } from "@/lib/api";
import { useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import { useResource } from "@/lib/query/hooks";
import { AutopayPanel } from "@/features/documents/AutopayPanel";
import { ConsentPanel } from "./ConsentPanel";
import { IncludedMinutesPanel } from "./IncludedMinutesPanel";
import { ConfirmMembershipUpiDialog } from "./ConfirmMembershipUpiDialog";
import { awaitingUtr, isExpiringToday } from "./expiry";
import { useMembership, useMembershipActions } from "./hooks";

/** One customer membership term: usage, renewal and autopay consent. */
export function MembershipDetailScreen({ id }: { id: string }) {
  const venue = useVenue();
  const { toast } = useToast();
  const q = useMembership(id);
  const m = q.data;
  const customer = useResource("customers", m?.customerId);
  const actions = useMembershipActions();
  const [utrOpen, setUtrOpen] = useState(false);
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
              <span className="flex flex-wrap gap-1">
                <StatusBadge kind="membership" value={m.status} />
                {isExpiringToday(m) ? <Badge tone="warning">Expiring today</Badge> : null}
              </span>
            </div>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div><dt className="text-foreground-muted">Starts</dt><dd>{formatInstant(m.startAt, venue.timezone)}</dd></div>
              <div><dt className="text-foreground-muted">Ends</dt><dd>{m.endAt ? formatInstant(m.endAt, venue.timezone) : "No end date"}</dd></div>
              <div><dt className="text-foreground-muted">Plan version</dt><dd>{m.planVersionId}</dd></div>
              {m.renewalCancelled === undefined ? null : <div><dt className="text-foreground-muted">Renewal</dt><dd>{m.renewalCancelled ? "Renewal cancelled" : "Renewal allowed"}</dd></div>}
            </dl>
          </Card>
          {m.includedMinutes === undefined || m.redeemedMinutes === undefined ? null : (
            <IncludedMinutesPanel includedMinutes={m.includedMinutes} reservedMinutes={m.reservedMinutes} redeemedMinutes={m.redeemedMinutes} />
          )}
          {actionError ? <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{actionError}</p> : null}
          {awaitingUtr(m) ? (
            <div className="flex flex-col gap-2 rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm">
              <p>This membership is waiting for the UPI payment to be confirmed. Its benefits cannot be used until you enter the UTR.</p>
              <Button icon="confirm" className="self-start" onClick={() => setUtrOpen(true)}>Confirm UTR</Button>
            </div>
          ) : null}
          {m.autopayEnabled === true ? (
            <>
              <ConsentPanel
                membership={m}
                busy={actions.consent.isPending}
                onChange={(granted, details) => void run(() => actions.consent.mutateAsync({ id: m.id, granted, expectedVersion: m.version, ...details }), granted ? "Autopay consent recorded" : "Autopay consent revoked")}
              />
              <AutopayPanel membershipId={m.id} />
            </>
          ) : null}
          <ConfirmMembershipUpiDialog membershipId={m.id} open={utrOpen} onOpenChange={setUtrOpen} />
        </div>
      ) : null}
    </ScreenFrame>
  );
}
