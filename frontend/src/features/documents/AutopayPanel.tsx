"use client";

import { Badge } from "@/components/ui/badge";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { useMembershipAutopay } from "./hooks";

const TONE = { requested: "info", charging: "info", succeeded: "success", failed: "danger", skipped: "neutral" } as const;

/** Autopay status and renewal charge attempts of one membership. Read only. */
export function AutopayPanel({ membershipId }: { membershipId: string }) {
  const venue = useVenue();
  const q = useMembershipAutopay(membershipId);
  return (
    <section aria-label="Autopay" className="flex flex-col gap-2 rounded-lg border p-4">
      <h3 className="text-sm font-medium">Autopay</h3>
      {q.isPending ? <LoadingState label="Loading autopay status" rows={1} /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : (
        <>
          <p className="text-sm">
            <Badge tone={q.data.autopayActive ? "success" : "neutral"}>{q.data.autopayActive ? "Active" : "Not active"}</Badge>{" "}
            {q.data.consent?.revokedAt ? `Consent revoked ${formatInstant(q.data.consent.revokedAt, venue.timezone)}.` : q.data.consent ? "Consent on file." : "No consent on file."}
          </p>
          {q.data.items.length === 0 ? <p className="text-sm text-foreground-muted">No renewal charge has been attempted.</p> : (
            <ul aria-label="Renewal charges" className="flex flex-col gap-1 text-sm">
              {q.data.items.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2"><Badge tone={TONE[c.state]}>{c.state}</Badge> {formatMoney(c.amount)} for the period from {formatInstant(c.periodStart, venue.timezone)}</span>
                  <span className="text-foreground-muted">{c.attempts} attempt{c.attempts === 1 ? "" : "s"}{c.failureReason ? `, ${c.failureReason}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
