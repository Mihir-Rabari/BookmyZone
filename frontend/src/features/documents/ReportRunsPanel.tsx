"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import { useReportRun, useReportRuns } from "./hooks";

const TONE = { queued: "info", running: "info", succeeded: "success", failed: "danger" } as const;

function RunDetail({ id }: { id: string }) {
  const q = useReportRun(id);
  if (q.isPending) return <LoadingState label="Loading report run" rows={2} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const r = q.data;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>Business date {r.businessDate}, revision {r.revision} of {r.latestRevision}. {r.rowCount === null ? "" : `${r.rowCount} rows.`}</p>
      {r.checksum ? <p className="text-foreground-muted">Checksum {r.checksum}</p> : null}
      {r.content ? <pre className="overflow-x-auto rounded-md border bg-surface-muted p-3 text-xs">{JSON.stringify(r.content, null, 2)}</pre> : <p className="text-foreground-muted">No stored content for this run.</p>}
    </div>
  );
}

/** Scheduled daily report runs and their revisions. */
export function ReportRunsPanel() {
  const venue = useVenue();
  const q = useReportRuns();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section aria-label="Scheduled report runs" className="flex flex-col gap-2 rounded-lg border bg-surface p-4">
      <h2 className="text-base font-semibold">Scheduled daily reports</h2>
      {q.isPending ? <LoadingState label="Loading report runs" rows={2} /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : q.data.items.length === 0 ? (
        <p className="text-sm text-foreground-muted">No scheduled report has run yet.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {q.data.items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Badge tone={TONE[r.status]}>{r.status}</Badge>
                {r.businessDate} revision {r.revision}
                <span className="text-foreground-muted">created {formatInstant(r.createdAt, venue.timezone)}</span>
              </span>
              <Button variant="link" size="sm" aria-label={`View report run ${r.businessDate} revision ${r.revision}`} onClick={() => setOpen(r.id)}>View</Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent title="Report run" description="Stored result of a scheduled daily report.">{open ? <RunDetail id={open} /> : null}</DialogContent>
      </Dialog>
    </section>
  );
}
