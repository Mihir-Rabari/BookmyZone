"use client";

import Link from "next/link";
import { ErrorState, LoadingState } from "@/components/ui/states";
import type { Dues } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";

/** Outstanding balances: total, count and one row per booking with an unpaid balance. */
export function DuesList({ dues, showCustomer }: { dues: Dues; showCustomer: boolean }) {
  const venue = useVenue();
  if (dues.items.length === 0) return <p className="text-sm text-foreground-muted">No outstanding dues.</p>;
  return (
    <ul aria-label="Outstanding dues" className="flex flex-col gap-2">
      {dues.items.map((d) => (
        <li key={d.bookingId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
          <span className="flex flex-col">
            <Link className="font-medium text-primary-text underline-offset-2 hover:underline" href={`/bookings/${d.bookingId}`}>
              Booking {d.bookingReference}
            </Link>
            <span className="text-foreground-muted">
              {showCustomer ? `${d.customerName}, ` : ""}
              {formatInstant(d.scheduledStartAt, venue.timezone)}, {d.state}
            </span>
          </span>
          <span className="flex flex-col text-right tabular-nums">
            <strong>{formatMoney(d.due)} due</strong>
            <span className="text-foreground-muted">
              Billed {formatMoney(d.billed)}, paid {formatMoney(d.paid)}
              {BigInt(d.credited.amountMinor) > 0n ? `, credited ${formatMoney(d.credited)}` : ""}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function CustomerDuesPanel({ query }: { query: { isPending: boolean; error: Error | null; data?: Dues; refetch: () => unknown } }) {
  if (query.isPending) return <LoadingState label="Loading dues" rows={1} />;
  if (query.error || !query.data) return <ErrorState error={query.error ?? new Error("No data")} onRetry={() => void query.refetch()} />;
  return (
    <section aria-label="Dues" className="flex flex-col gap-2">
      <p className="text-sm">
        Total due: <strong className="tabular-nums">{formatMoney(query.data.totalDue)}</strong> across {query.data.count} booking{query.data.count === 1 ? "" : "s"}.
      </p>
      <DuesList dues={query.data} showCustomer={false} />
    </section>
  );
}
