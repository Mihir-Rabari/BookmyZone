"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { FilterBar } from "@/components/ui/filter-bar";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { Icon } from "@/design-system/icons";
import type { Customer } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";
import { useResourceList } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { CustomerFormDialog } from "./CustomerFormDialog";
import { useCursorPages } from "./use-cursor-pages";

const ALL = "all";
const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
  { value: ALL, label: "All statuses" },
];

export function CustomersListScreen() {
  const router = useRouter();
  const { toast } = useToast();
  const [filters, setFilters, resetFilters] = useUrlState({ q: "", status: "active" });
  const pages = useCursorPages();
  const [creating, setCreating] = useState(false);
  const list = useResourceList("customers", {
    q: filters.q || undefined,
    status: filters.status === ALL ? undefined : filters.status,
    cursor: pages.cursor,
    limit: 25,
  });

  const columns: ColumnDef<Customer, unknown>[] = [
    {
      id: "name",
      header: "Customer",
      accessorKey: "name",
      cell: ({ row }) => (
        <Link className="font-medium text-primary-text underline-offset-4 hover:underline" href={`/customers/${row.original.id}`}>
          {row.original.name}
        </Link>
      ),
    },
    { id: "uid", header: "Customer ID", accessorKey: "uid" },
    { id: "phone", header: "Phone", accessorKey: "phone" },
    { id: "plan", header: "Default plan", cell: ({ row }) => row.original.defaultPlanName ?? "None" },
    { id: "bookings", header: "Bookings", accessorKey: "bookingCount" },
    { id: "spend", header: "Total spend", cell: ({ row }) => formatMoney(row.original.totalSpend) },
    {
      id: "status",
      header: "Status",
      cell: ({ row }) => <Badge tone={row.original.status === "active" ? "success" : "neutral"}>{row.original.status === "active" ? "Active" : "Archived"}</Badge>,
    },
  ];

  return (
    <ScreenFrame
      path="/customers"
      actions={
        <Button onClick={() => setCreating(true)}>
          <Icon name="add" /> New customer
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <FilterBar label="Customer filters" onReset={() => { pages.reset(); resetFilters(); }}>
          <FormField label="Search">
            <Input value={filters.q} onChange={(e) => { pages.reset(); setFilters({ q: e.target.value }); }} placeholder="Name" />
          </FormField>
          <FormField label="Status">
            <Select options={STATUS_OPTIONS} value={filters.status} onValueChange={(v) => { pages.reset(); setFilters({ status: v }); }} />
          </FormField>
        </FilterBar>
        <DataTable
          caption="Customers"
          columns={columns}
          data={list.data?.items ?? []}
          getRowId={(c) => c.id}
          loading={list.isPending}
          error={list.error}
          onRetry={() => void list.refetch()}
          emptyTitle={filters.q ? "No customers match your search" : "No customers yet"}
          emptyDescription={filters.q ? "Try a different name or clear the filters." : "Create a customer to start taking bookings for them."}
          pagination={pages.pagination(list.data?.nextCursor)}
        />
      </div>
      <CustomerFormDialog
        open={creating}
        onOpenChange={setCreating}
        onSaved={(c) => {
          setCreating(false);
          toast({ title: `${c.name} created`, description: `Customer ID ${c.uid}`, tone: "success" });
          router.push(`/customers/${c.id}`);
        }}
      />
    </ScreenFrame>
  );
}
