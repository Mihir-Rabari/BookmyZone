"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { useMemo, useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import { FilterBar } from "@/components/ui/filter-bar";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { StatCard } from "@/components/ui/stat-card";
import { useToast } from "@/components/ui/toast";
import { Icon } from "@/design-system/icons";
import { describeError } from "@/lib/api";
import type { Expense } from "@/lib/api/schemas";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatMoney } from "@/lib/formatting";
import { useResourceList, useResourceMutations } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { ALL, useCursorPager } from "../payments/lib";
import { ExpenseFormDialog, EXPENSE_CATEGORIES } from "./ExpenseForm";

const STATUS_OPTIONS = [
  { value: ALL, label: "All entries" },
  { value: "active", label: "Active" },
  { value: "archived", label: "Reversed" },
];
const categoryLabel = (v: string) => EXPENSE_CATEGORIES.find((c) => c.value === v)?.label ?? v;

function venueToday(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function ExpensesScreen() {
  const venue = useVenue();
  const { can } = useSession();
  const { toast } = useToast();
  const canManage = can("finance.manage");
  const [f, setF, reset] = useUrlState({ status: ALL });
  const pager = useCursorPager();
  const query = useResourceList("expenses", { status: f.status === ALL ? undefined : f.status, cursor: pager.cursor });
  const { archive } = useResourceMutations("expenses");
  const [adding, setAdding] = useState(false);
  const [reversing, setReversing] = useState<Expense | null>(null);
  const items = useMemo(() => query.data?.items ?? [], [query.data]);

  const activeTotal = useMemo(() => {
    const act = items.filter((e) => e.status === "active");
    const sum = act.reduce((a, e) => a + BigInt(e.amount.amountMinor), 0n);
    return { amountMinor: sum.toString(), currency: items[0]?.amount.currency ?? "INR" };
  }, [items]);

  const columns = useMemo<ColumnDef<Expense, unknown>[]>(
    () => [
      { id: "note", header: "Receipt reference", cell: ({ row }) => row.original.note ?? "None" },
      { id: "category", header: "Category", cell: ({ row }) => categoryLabel(row.original.category) },
      { accessorKey: "incurredOn", header: "Date" },
      { id: "amount", header: "Amount", cell: ({ row }) => <span className="tabular-nums">{formatMoney(row.original.amount)}</span> },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) =>
          row.original.status === "archived" ? (
            <Badge tone="neutral"><Icon name="archive" className="h-3.5 w-3.5" /> Reversed</Badge>
          ) : (
            <Badge tone="success"><Icon name="success" className="h-3.5 w-3.5" /> Recorded</Badge>
          ),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) =>
          canManage && row.original.reversible !== false && row.original.status === "active" ? (
            <Button variant="link" size="sm" aria-label={`Reverse expense ${row.original.name}`} onClick={() => setReversing(row.original)}>
              Reverse
            </Button>
          ) : null,
      },
    ],
    [canManage],
  );

  return (
    <ScreenFrame
      path="/expenses"
      actions={canManage ? <Button icon="add" onClick={() => setAdding(true)}>Record expense</Button> : undefined}
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <StatCard label="Recorded on this page" value={formatMoney(activeTotal)} hint="Reversed entries are excluded" icon="expenses" loading={query.isPending} />
          <StatCard label="Entries on this page" value={items.length} icon="inbox" loading={query.isPending} />
        </div>
        <FilterBar label="Expense filters" onReset={() => { reset(); pager.reset(); }}>
          <FormField label="Show">
            <Select options={STATUS_OPTIONS} value={f.status} onValueChange={(v) => { pager.reset(); setF({ status: v }); }} />
          </FormField>
        </FilterBar>
        <DataTable
          caption="Expenses"
          columns={columns}
          data={items}
          getRowId={(e) => e.id}
          loading={query.isPending}
          error={query.error}
          onRetry={() => query.refetch()}
          emptyTitle="No expenses recorded"
          emptyDescription={canManage ? "Use Record expense to add the first one." : undefined}
          pagination={{
            hasNext: Boolean(query.data?.nextCursor),
            hasPrevious: pager.hasPrevious,
            onNext: () => query.data?.nextCursor && pager.next(query.data.nextCursor),
            onPrevious: pager.previous,
          }}
        />
      </div>
      <ExpenseFormDialog open={adding} onOpenChange={setAdding} today={venueToday(venue.timezone)} />
      <ConfirmDialog
        open={Boolean(reversing)}
        onOpenChange={(o) => !o && setReversing(null)}
        title="Reverse this expense?"
        description={reversing ? `${reversing.category} (${formatMoney(reversing.amount)}) stays in history marked as reversed. It is excluded from totals and the action is audited.` : ""}
        confirmLabel="Reverse expense" confirmIcon="restore"
        destructive
        loading={archive.isPending}
        onConfirm={async () => {
          if (!reversing) return;
          try {
            await archive.mutateAsync({ id: reversing.id, expectedVersion: reversing.version });
            toast({ tone: "success", title: "Expense reversed" });
            setReversing(null);
          } catch (e) {
            toast({ tone: "danger", title: "Could not reverse the expense", description: describeError(e).message });
            setReversing(null);
          }
        }}
      />
    </ScreenFrame>
  );
}
