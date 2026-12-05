"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { useMemo } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { DetailPanel } from "@/components/ui/detail-panel";
import { FilterBar } from "@/components/ui/filter-bar";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ErrorState, LoadingState } from "@/components/ui/states";
import type { InvoiceSummary } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { useUrlState } from "@/lib/url-state";
import { ALL, useCursorPager } from "../payments/lib";
import { DocumentView, KIND_LABEL, KindBadge } from "./DocumentView";
import { useDocument, useDocuments } from "./hooks";

const KIND_OPTIONS = [{ value: ALL, label: "All documents" }, ...Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))];

/** Invoices, receipts and credit notes, newest first. */
export function InvoicesScreen() {
  const venue = useVenue();
  const [f, setF, reset] = useUrlState({ kind: ALL, number: "", detail: "" });
  const pager = useCursorPager();
  const query = useDocuments({ kind: f.kind === ALL ? undefined : f.kind, number: f.number || undefined, cursor: pager.cursor });
  const detail = useDocument(f.detail || undefined);
  const columns = useMemo<ColumnDef<InvoiceSummary, unknown>[]>(
    () => [
      { accessorKey: "number", header: "Number" },
      { id: "kind", header: "Type", cell: ({ row }) => <KindBadge kind={row.original.kind} /> },
      { id: "amount", header: "Amount", cell: ({ row }) => <span className="tabular-nums">{formatMoney(row.original.amount)}</span> },
      { id: "issued", header: "Issued", cell: ({ row }) => formatInstant(row.original.issuedAt, venue.timezone) },
      { id: "for", header: "For", cell: ({ row }) => (row.original.bookingId ? `Booking ${row.original.bookingId}` : row.original.membershipId ? `Membership ${row.original.membershipId}` : "Unlinked") },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => (
          <Button variant="link" size="sm" aria-label={`View ${row.original.number}`} onClick={() => setF({ detail: row.original.id })}>
            View
          </Button>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [venue.timezone],
  );
  return (
    <ScreenFrame path="/invoices">
      <div className="flex flex-col gap-4">
        <FilterBar label="Document filters" onReset={() => { reset(); pager.reset(); }}>
          <FormField label="Type">
            <Select options={KIND_OPTIONS} value={f.kind} onValueChange={(v) => { pager.reset(); setF({ kind: v }); }} />
          </FormField>
          <FormField label="Number" help="Exact document number">
            <Input value={f.number} onChange={(e) => { pager.reset(); setF({ number: e.target.value.trim() }); }} />
          </FormField>
        </FilterBar>
        <DataTable
          caption="Invoices and receipts"
          columns={columns}
          data={query.data?.items ?? []}
          getRowId={(d) => d.id}
          loading={query.isPending}
          error={query.error}
          onRetry={() => query.refetch()}
          emptyTitle="No documents found"
          emptyDescription="Invoices, receipts and credit notes appear here once they are issued."
          pagination={{ hasNext: Boolean(query.data?.nextCursor), hasPrevious: pager.hasPrevious, onNext: () => query.data?.nextCursor && pager.next(query.data.nextCursor), onPrevious: pager.previous }}
        />
      </div>
      <DetailPanel open={Boolean(f.detail)} onOpenChange={(o) => !o && setF({ detail: "" })} title="Document" description="Issued documents are immutable. A correction is a new credit note.">
        {detail.isPending ? <LoadingState label="Loading document" rows={3} /> : detail.error ? <ErrorState error={detail.error} onRetry={() => void detail.refetch()} /> : <DocumentView doc={detail.data} />}
      </DetailPanel>
    </ScreenFrame>
  );
}
