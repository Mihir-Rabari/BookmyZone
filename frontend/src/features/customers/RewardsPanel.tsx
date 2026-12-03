"use client";

import { REWARD_RULES } from "@/features/loyalty/reward-rules";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat-card";
import { useVenue } from "@/lib/auth/session";
import { formatDuration, formatInstant } from "@/lib/formatting";
import type { z } from "zod";
import type { ledgerEntrySchema } from "@/lib/api/schemas";
import { useCustomerLedger, useCustomerRewards } from "./hooks";
import { useCursorPages } from "./use-cursor-pages";

type LedgerEntry = z.infer<typeof ledgerEntrySchema>;

const KIND: Record<LedgerEntry["kind"], { label: string; tone: "success" | "info" | "neutral" | "danger" | "warning" }> = {
  earned: { label: "Earned", tone: "success" },
  reserved: { label: "Reserved", tone: "info" },
  consumed: { label: "Used", tone: "neutral" },
  forfeited: { label: "Forfeited", tone: "danger" },
  released: { label: "Released", tone: "info" },
  expired: { label: "Expired", tone: "warning" },
  adjusted: { label: "Adjusted", tone: "warning" },
};

/** Reward balance, loyalty progress and the append-only ledger for one customer. Shared by the customer profile and the loyalty screen. */
export function RewardsPanel({ customerId }: { customerId: string }) {
  const venue = useVenue();
  const rewards = useCustomerRewards(customerId);
  const pages = useCursorPages();
  const ledger = useCustomerLedger(customerId, { cursor: pages.cursor, limit: 20 });

  const columns: ColumnDef<LedgerEntry, unknown>[] = [
    { id: "at", header: "When", cell: ({ row }) => formatInstant(row.original.at, venue.timezone) },
    { id: "kind", header: "Entry", cell: ({ row }) => <Badge tone={KIND[row.original.kind].tone}>{KIND[row.original.kind].label}</Badge> },
    { id: "minutes", header: "Minutes", cell: ({ row }) => formatDuration(row.original.minutes) },
    { id: "booking", header: "Booking", cell: ({ row }) => row.original.bookingId ?? "None" },
    { id: "note", header: "Note", cell: ({ row }) => row.original.note ?? "" },
  ];

  const r = rewards.data;
  const threshold = r?.thresholdMinutes;
  const progress = r?.progressMinutes;
  const showProgress = threshold !== undefined && progress !== undefined;
  const pct = showProgress && threshold > 0 ? Math.min(100, Math.round((progress / threshold) * 100)) : 0;
  return (
    <div className="flex flex-col gap-4">
      {rewards.isPending ? <LoadingState label="Loading reward balance" rows={2} /> : null}
      {rewards.isError ? <ErrorState error={rewards.error} onRetry={() => void rewards.refetch()} /> : null}
      {r ? (
        <>
          <div className={r.expiringMinutes === undefined ? "grid gap-3 sm:grid-cols-2" : "grid gap-3 sm:grid-cols-3"}>
            <StatCard label="Reward hours available" value={formatDuration(r.availableMinutes)} icon="loyalty" />
            <StatCard label="Reserved for bookings" value={formatDuration(r.reservedMinutes)} icon="bookings" />
            {r.expiringMinutes !== undefined ? <StatCard label="Expiring soon" value={formatDuration(r.expiringMinutes)} icon="clock" /> : null}
          </div>
          {showProgress && threshold !== undefined && progress !== undefined ? (
          <div className="flex flex-col gap-1.5 rounded-lg border p-4">
            <div className="flex justify-between text-sm">
              <span className="font-medium">Progress to next reward</span>
              <span className="tabular-nums">
                {formatDuration(progress)} of {formatDuration(threshold)}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Progress to next reward"
              aria-valuemin={0}
              aria-valuemax={threshold}
              aria-valuenow={Math.min(progress, threshold)}
              aria-valuetext={`${pct} percent`}
              className="h-2 overflow-hidden rounded-full bg-surface-muted"
            >
              <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
            </div>
          </div>
          ) : null}
        </>
      ) : null}
      <ul className="list-disc pl-5 text-xs text-foreground-muted" aria-label="Reward rules">
        {REWARD_RULES.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
        <li>Loyalty progress starts from the first eligible credit.</li>
      </ul>
      <h3 className="text-base font-semibold">Reward ledger</h3>
      <DataTable
        caption="Reward ledger"
        columns={columns}
        data={ledger.data?.items ?? []}
        getRowId={(e) => e.id}
        loading={ledger.isPending}
        error={ledger.error}
        onRetry={() => void ledger.refetch()}
        emptyTitle="No ledger entries"
        emptyDescription="Reward hours earned, reserved and used appear here."
        pagination={pages.pagination(ledger.data?.nextCursor)}
      />
    </div>
  );
}
