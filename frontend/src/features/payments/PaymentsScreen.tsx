"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { useMemo, useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { DataTable } from "@/components/ui/data-table";
import { DetailPanel } from "@/components/ui/detail-panel";
import { FilterBar } from "@/components/ui/filter-bar";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Icon } from "@/design-system/icons";
import type { Payment } from "@/lib/api/schemas";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { usePayments } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { DocumentView } from "@/features/documents/DocumentView";
import { usePaymentReceipt } from "@/features/documents/hooks";
import { ExportPanel } from "@/features/reports/ExportPanel";
import { addDays, validateRange } from "@/features/reports/report-model";
import { RefundForm } from "./RefundForm";
import { ALL, dayStartIso, subtractMoney, useCursorPager } from "./lib";

const STATUS_OPTIONS = [
  { value: ALL, label: "All statuses" },
  { value: "created", label: "Created" },
  { value: "pending", label: "Pending" },
  { value: "captured", label: "Captured" },
  { value: "failed", label: "Failed" },
  { value: "partial_refund", label: "Partly refunded" },
  { value: "refunded", label: "Refunded" },
];
const METHOD_LABEL: Record<string, string> = { cash: "Cash", upi: "UPI", razorpay: "Razorpay" };
const MODE_OPTIONS = [
  { value: ALL, label: "All modes" },
  { value: "upi", label: "UPI" },
  { value: "cash", label: "Cash" },
  { value: "razorpay", label: "Razorpay" },
];
const modeLabel = (m: string | null | undefined) => (m ? (METHOD_LABEL[m] ?? m) : "Not recorded");
const todayIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const paidFor = (p: Payment) => (p.bookingReference ? `Booking ${p.bookingReference}` : p.bookingId ? "Booking" : p.membershipId ? "Membership" : "Unlinked");

export function PaymentsScreen() {
  const venue = useVenue();
  const today = todayIn(venue.timezone);
  const [f, setF, reset] = useUrlState({ status: ALL, mode: ALL, from: addDays(today, -29), to: today, detail: "" });
  const pager = useCursorPager();
  const rangeError = validateRange(f.from, f.to);
  const query = usePayments({
    status: f.status === ALL ? undefined : f.status,
    method: f.mode === ALL ? undefined : f.mode,
    ...(rangeError ? {} : { from: dayStartIso(f.from, venue.timezone), to: dayStartIso(addDays(f.to, 1), venue.timezone) }),
    cursor: pager.cursor,
  });
  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const selected = items.find((p) => p.id === f.detail);

  const columns = useMemo<ColumnDef<Payment, unknown>[]>(
    () => [
      { id: "date", header: "Date", cell: ({ row }) => formatInstant(row.original.capturedAt ?? row.original.createdAt, venue.timezone) },
      {
        id: "customer",
        header: "Customer",
        cell: ({ row }) => (row.original.customerName ? <span>{row.original.customerName}{row.original.customerPhone ? <span className="block text-xs text-foreground-muted">{row.original.customerPhone}</span> : null}</span> : "-"),
      },
      { id: "source", header: "For", cell: ({ row }) => paidFor(row.original) },
      { id: "method", header: "Mode", cell: ({ row }) => modeLabel(row.original.method) },
      { id: "utr", header: "UTR", cell: ({ row }) => <span className="font-mono text-xs">{row.original.utr ?? "-"}</span> },
      { id: "status", header: "Status", cell: ({ row }) => <StatusBadge kind="payment" value={row.original.status} /> },
      { id: "amount", header: "Amount", cell: ({ row }) => <span className="tabular-nums">{formatMoney(row.original.amount)}</span> },
      { id: "refunded", header: "Refunded", cell: ({ row }) => <span className="tabular-nums">{formatMoney(row.original.refunded)}</span> },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => (
          <Button variant="link" size="sm" onClick={() => setF({ detail: row.original.id })} aria-label={`View payment ${row.original.id}`}>
            Details
          </Button>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [venue.timezone, f.detail],
  );

  const pageTotals = useMemo(() => {
    const currency = items[0]?.amount.currency ?? "INR";
    let captured = 0n;
    let refunded = 0n;
    for (const p of items) {
      if (p.status === "failed" || p.status === "created" || p.status === "pending") continue;
      captured += BigInt(p.amount.amountMinor);
      refunded += BigInt(p.refunded.amountMinor);
    }
    return { captured: { amountMinor: captured.toString(), currency }, refunded: { amountMinor: refunded.toString(), currency } };
  }, [items]);
  const byMode = useMemo(() => {
    const m = { upi: 0n, cash: 0n };
    for (const p of items) {
      if (p.status === "failed" || p.status === "created" || p.status === "pending") continue;
      if (p.method === "upi" || p.method === "cash") m[p.method] += BigInt(p.amount.amountMinor) - BigInt(p.refunded.amountMinor);
    }
    const currency = items[0]?.amount.currency ?? "INR";
    return { upi: { amountMinor: m.upi.toString(), currency }, cash: { amountMinor: m.cash.toString(), currency } };
  }, [items]);
  const awaiting = items.filter((p) => p.status === "created" || p.status === "pending").length;

  return (
    <ScreenFrame path="/payments">
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <StatCard label="Collected on this page" value={formatMoney(pageTotals.captured)} icon="payments" loading={query.isPending} />
          <StatCard label="UPI (net)" value={formatMoney(byMode.upi)} icon="payments" loading={query.isPending} />
          <StatCard label="Cash (net)" value={formatMoney(byMode.cash)} icon="payments" loading={query.isPending} />
          <StatCard label="Refunded on this page" value={formatMoney(pageTotals.refunded)} icon="refunds" loading={query.isPending} />
          <StatCard label="Awaiting confirmation" value={awaiting} hint="Created or pending payments" icon="clock" loading={query.isPending} />
        </div>
        <FilterBar
          label="Payment filters"
          onReset={() => {
            reset();
            pager.reset();
          }}
        >
          <FormField label="Mode">
            <Select options={MODE_OPTIONS} value={f.mode} onValueChange={(v) => { pager.reset(); setF({ mode: v }); }} />
          </FormField>
          <FormField label="From">
            <DatePicker value={f.from} onChange={(v) => { pager.reset(); setF({ from: v }); }} />
          </FormField>
          <FormField label="To" error={rangeError ?? undefined}>
            <DatePicker value={f.to} onChange={(v) => { pager.reset(); setF({ to: v }); }} invalid={Boolean(rangeError)} />
          </FormField>
          <FormField label="Status">
            <Select
              options={STATUS_OPTIONS}
              value={f.status}
              onValueChange={(v) => {
                pager.reset();
                setF({ status: v });
              }}
            />
          </FormField>
          <Button variant="secondary" size="sm" onClick={() => query.refetch()} loading={query.isFetching && !query.isPending}>
            <Icon name="refresh" /> Refresh
          </Button>
        </FilterBar>
        <DataTable
          caption="Payments"
          columns={columns}
          data={items}
          getRowId={(p) => p.id}
          loading={query.isPending}
          error={query.error}
          onRetry={() => query.refetch()}
          emptyTitle="No payments found"
          emptyDescription="Payments appear here once bookings or memberships are paid."
          pagination={{
            hasNext: Boolean(query.data?.nextCursor),
            hasPrevious: pager.hasPrevious,
            onNext: () => query.data?.nextCursor && pager.next(query.data.nextCursor),
            onPrevious: pager.previous,
          }}
        />
        <ExportPanel type="payments" from={f.from} to={f.to} disabled={Boolean(rangeError)} />
      </div>
      <DetailPanel
        open={Boolean(f.detail)}
        onOpenChange={(o) => !o && setF({ detail: "" })}
        title={`Payment ${f.detail}`}
        description="Payment state is read from the server. Records are append-only."
      >
        {selected ? <PaymentDetail payment={selected} timezone={venue.timezone} /> : <p className="text-sm text-foreground-muted">This payment is not on the current page. Clear filters or page back to find it.</p>}
      </DetailPanel>
    </ScreenFrame>
  );
}

function PaymentDetail({ payment: p, timezone }: { payment: Payment; timezone: string }) {
  const { can } = useSession();
  const remaining = subtractMoney(p.amount, p.refunded);
  const refundable = (p.status === "captured" || p.status === "partial_refund") && BigInt(remaining.amountMinor) > 0n;
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-foreground-muted">Status</dt>
        <dd><StatusBadge kind="payment" value={p.status} /></dd>
        <dt className="text-foreground-muted">Mode</dt>
        <dd>{modeLabel(p.method)}</dd>
        {p.customerName ? (<><dt className="text-foreground-muted">Customer</dt><dd>{p.customerName}{p.customerPhone ? `, ${p.customerPhone}` : ""}</dd></>) : null}
        {p.utr ? (<><dt className="text-foreground-muted">UTR</dt><dd className="font-mono">{p.utr}</dd></>) : null}
        {p.note ? (<><dt className="text-foreground-muted">Note</dt><dd>{p.note}</dd></>) : null}
        <dt className="text-foreground-muted">Amount</dt>
        <dd className="tabular-nums">{formatMoney(p.amount)}</dd>
        <dt className="text-foreground-muted">Refunded</dt>
        <dd className="tabular-nums">{formatMoney(p.refunded)}</dd>
        <dt className="text-foreground-muted">Net received</dt>
        <dd className="tabular-nums">{formatMoney(remaining)}</dd>
        <dt className="text-foreground-muted">For</dt>
        <dd>{paidFor(p)}</dd>
        <dt className="text-foreground-muted">Created</dt>
        <dd>{formatInstant(p.createdAt, timezone)}</dd>
      </dl>
      {p.method === "razorpay" && (p.status === "created" || p.status === "pending") ? (
        <p role="status" className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">
          Waiting for Razorpay. The server verifies the payment signature; this screen never marks a payment as paid.
        </p>
      ) : null}
      {p.status === "failed" ? (
        <p role="status" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
          This payment failed verification or capture. The booking stays unpaid until a new payment is captured.
        </p>
      ) : null}
      {p.status === "captured" || p.status === "partial_refund" || p.status === "refunded" ? <ReceiptSection paymentId={p.id} /> : null}
      {refundable && can("finance.manage") ? <RefundForm payment={p} remaining={remaining} /> : null}
      {refundable && !can("finance.manage") ? (
        <p className="text-sm text-foreground-muted">Refunds need the finance manager permission.</p>
      ) : null}
    </div>
  );
}

function ReceiptSection({ paymentId }: { paymentId: string }) {
  const [open, setOpen] = useState(false);
  const receipt = usePaymentReceipt(open ? paymentId : undefined);
  return (
    <section aria-label="Receipt" className="flex flex-col gap-2">
      <Button variant="secondary" size="sm" onClick={() => setOpen((o) => !o)}>
        <Icon name="invoices" /> {open ? "Hide receipt" : "View receipt"}
      </Button>
      {open && receipt.isPending ? <LoadingState label="Loading receipt" rows={2} /> : null}
      {open && receipt.error ? <ErrorState error={receipt.error} onRetry={() => void receipt.refetch()} /> : null}
      {open && receipt.data ? <DocumentView doc={receipt.data} /> : null}
    </section>
  );
}
