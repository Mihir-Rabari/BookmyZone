"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { useMemo } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { DatePicker } from "@/components/ui/date-picker";
import { FilterSelect, FilterToolbar } from "@/components/ui/filter-toolbar";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import type { AuditEntry } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import { useAuditLog } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { ALL, useCursorPager } from "../payments/lib";
import { redactText } from "./redact";

const ENTITY_OPTIONS = [
  { value: ALL, label: "All entities" },
  { value: "booking", label: "Booking" },
  { value: "payment", label: "Payment" },
  { value: "daily-closing", label: "Daily closing" },
  { value: "expenses", label: "Expense" },
  { value: "membership", label: "Membership" },
  { value: "session", label: "Session" },
  { value: "attention", label: "Attention case" },
  { value: "export", label: "Export" },
  { value: "policies", label: "Policies" },
  { value: "pricing", label: "Pricing" },
  { value: "schedule", label: "Working hours" },
];

export function AuditScreen() {
  const venue = useVenue();
  const [f, setF, reset] = useUrlState({ entityType: ALL, actor: "", action: "", from: "", to: "" });
  const pager = useCursorPager();
  const invalidRange = Boolean(f.from && f.to && f.to < f.from);
  const query = useAuditLog({
    entityType: f.entityType === ALL ? undefined : f.entityType,
    actor: f.actor.trim() || undefined,
    action: f.action.trim() || undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    cursor: pager.cursor,
  });
  const items = useMemo(() => query.data?.items ?? [], [query.data]);

  const columns = useMemo<ColumnDef<AuditEntry, unknown>[]>(
    () => [
      { id: "at", header: "When", cell: ({ row }) => formatInstant(row.original.at, venue.timezone, { dateStyle: "medium", timeStyle: "medium" }) },
      { accessorKey: "actor", header: "Actor" },
      { accessorKey: "action", header: "Action" },
      { id: "entity", header: "Entity", cell: ({ row }) => `${row.original.entityType} ${row.original.entityId}` },
      { id: "reason", header: "Reason", cell: ({ row }) => (row.original.reason ? redactText(row.original.reason) : <span className="text-foreground-subtle">None recorded</span>) },
      { accessorKey: "correlationId", header: "Reference" },
    ],
    [venue.timezone],
  );

  return (
    <ScreenFrame path="/audit">
      <div className="flex flex-col gap-4">
        <FilterToolbar
          label="Audit filters"
          onReset={() => { reset(); pager.reset(); }}
          more={
            <>
              <FormField label="Actor" help="User id or system label, exact match">
                <Input value={f.actor} onChange={(e) => { pager.reset(); setF({ actor: e.target.value }); }} />
              </FormField>
              <FormField label="Action" help="Exact name, for example booking.shifted">
                <Input value={f.action} onChange={(e) => { pager.reset(); setF({ action: e.target.value }); }} />
              </FormField>
              <FormField label="From">
                <DatePicker value={f.from} onChange={(v) => { pager.reset(); setF({ from: v }); }} placeholder="Any date" />
              </FormField>
              <FormField label="To" error={invalidRange ? "The end date is before the start date" : undefined}>
                <DatePicker value={f.to} onChange={(v) => { pager.reset(); setF({ to: v }); }} placeholder="Any date" invalid={invalidRange} />
              </FormField>
            </>
          }
          moreActive={[f.actor, f.action, f.from, f.to].filter(Boolean).length}
          trailing={<Button icon="refresh" variant="secondary" size="sm" onClick={() => query.refetch()}>Refresh</Button>}
        >
          <FilterSelect label="Entity" options={ENTITY_OPTIONS} value={f.entityType} onValueChange={(v) => { pager.reset(); setF({ entityType: v }); }} />
        </FilterToolbar>
        <p className="text-xs text-foreground-muted">The audit log is read only. Emails, phone numbers and tokens in free text are redacted.</p>
        <DataTable
          caption="Audit log"
          columns={columns}
          data={invalidRange ? [] : items}
          getRowId={(a) => a.id}
          loading={query.isPending && !invalidRange}
          error={query.error}
          onRetry={() => query.refetch()}
          emptyTitle={invalidRange ? "Fix the date range" : "No audit entries match"}
          emptyDescription={invalidRange ? "The end date must be on or after the start date." : "Try widening the filters."}
          pagination={{
            hasNext: Boolean(query.data?.nextCursor),
            hasPrevious: pager.hasPrevious,
            onNext: () => query.data?.nextCursor && pager.next(query.data.nextCursor),
            onPrevious: pager.previous,
          }}
        />
      </div>
    </ScreenFrame>
  );
}
