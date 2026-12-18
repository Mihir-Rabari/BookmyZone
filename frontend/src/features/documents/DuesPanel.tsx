"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { ApiError, describeError } from "@/lib/api";
import { minorToMajorInput, parseMajorToMinor } from "@/features/payments/lib";
import { ErrorState, LoadingState } from "@/components/ui/states";
import type { Dues, Money } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { useBookingHref } from "@/lib/booking-href";
import { useCollectDues } from "./hooks";

/** Outstanding balances: total, count and one row per booking with an unpaid balance. */
export function DuesList({ dues, showCustomer }: { dues: Dues; showCustomer: boolean }) {
  const venue = useVenue();
  const bookingHref = useBookingHref();
  if (dues.items.length === 0) return <p className="text-sm text-foreground-muted">No outstanding dues.</p>;
  return (
    <ul aria-label="Outstanding dues" className="flex flex-col gap-2">
      {dues.items.map((d) => (
        <li key={d.bookingId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
          <span className="flex flex-col">
            <Link className="font-medium text-primary-text underline-offset-2 hover:underline" href={bookingHref(d.bookingId)}>
              Booking {d.bookingReference}
            </Link>
            <span className="text-foreground-muted">
              {showCustomer ? `${d.customerName}, ` : ""}
              {formatInstant(d.scheduledStartAt, venue.timezone)}, {d.state}
            </span>
          </span>
          <span className="flex flex-col text-right tabular-nums">
            <strong>
              {formatMoney(d.due)} due{" "}
              <span data-testid="payment-status" className="font-normal text-foreground-muted">({d.paymentStatus === "partially_paid" ? "partly paid" : "unpaid"})</span>
            </strong>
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

/** Cash collection: the server applies the amount to the oldest dues first and refuses more than the total owed. */
function CollectDuesForm({ customerId, total }: { customerId: string; total: Money }) {
  const { toast } = useToast();
  const collect = useCollectDues(customerId);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const minor = parseMajorToMinor(amount);
    if (!minor) return setError("Enter an amount greater than zero, with at most 2 decimals");
    if (BigInt(minor) > BigInt(total.amountMinor)) return setError(`Cannot exceed ${formatMoney(total)}`);
    try {
      const r = await collect.mutateAsync({ amountMinor: minor });
      toast({ tone: "success", title: "Cash collected", description: `${formatMoney(r.collected)} applied to the oldest dues first. Still due: ${formatMoney(r.remainingDue)}.` });
      setAmount("");
    } catch (err) {
      setError(err instanceof ApiError && err.fieldErrors?.amountMinor ? err.fieldErrors.amountMinor[0] : describeError(err).message);
    }
  };
  return (
    <form onSubmit={submit} noValidate aria-label="Collect cash against dues" className="flex flex-col gap-2 rounded-md border p-3">
      <FormField label="Cash collected" help={`Applied to the oldest dues first. Up to ${formatMoney(total)}.`} error={error ?? undefined}>
        <Input inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={minorToMajorInput(total)} />
      </FormField>
      <Button icon="collect" type="submit" size="sm" className="self-start" loading={collect.isPending}>Collect cash</Button>
    </form>
  );
}

export function CustomerDuesPanel({ customerId, query }: { customerId?: string; query: { isPending: boolean; error: Error | null; data?: Dues; refetch: () => unknown } }) {
  if (query.isPending) return <LoadingState label="Loading dues" rows={1} />;
  if (query.error || !query.data) return <ErrorState error={query.error ?? new Error("No data")} onRetry={() => void query.refetch()} />;
  return (
    <section aria-label="Dues" className="flex flex-col gap-2">
      <p className="text-sm">
        Total due: <strong className="tabular-nums">{formatMoney(query.data.totalDue)}</strong> across {query.data.count} booking{query.data.count === 1 ? "" : "s"}.
      </p>
      <DuesList dues={query.data} showCustomer={false} />
      {customerId && BigInt(query.data.totalDue.amountMinor) > 0n ? <CollectDuesForm customerId={customerId} total={query.data.totalDue} /> : null}
    </section>
  );
}
