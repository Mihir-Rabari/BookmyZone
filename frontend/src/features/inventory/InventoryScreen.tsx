"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { useMemo, useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { DataTable } from "@/components/ui/data-table";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ForbiddenState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { isoToLocalInput, localInputToIso } from "@/features/resource-kit/fields";
import { useLookup } from "@/features/resource-kit/lookups";
import { holdingBookings } from "@/features/resource-kit/usage";
import { useSession } from "@/lib/auth/session";
import type { Asset } from "@/lib/api/schemas";
import { useBookings } from "@/lib/query/hooks";
import { computeStock, type StockRow } from "./stock";

const CONDITIONS = [
  { value: "new", label: "New" },
  { value: "good", label: "Good" },
  { value: "worn", label: "Worn" },
  { value: "damaged", label: "Damaged" },
];

export function InventoryScreen() {
  const { can } = useSession();
  if (!can("resources.manage")) {
    return (
      <ScreenFrame path="/inventory">
        <ForbiddenState />
      </ScreenFrame>
    );
  }
  return (
    <ScreenFrame path="/inventory">
      <Tabs defaultValue="stock">
        <TabsList aria-label="Inventory sections">
          <TabsTrigger value="stock">Stock by interval</TabsTrigger>
          <TabsTrigger value="assets">Assets</TabsTrigger>
          <TabsTrigger value="categories">Categories</TabsTrigger>
        </TabsList>
        <TabsContent value="stock" className="pt-4">
          <StockPanel />
        </TabsContent>
        <TabsContent value="assets" className="pt-4">
          <AssetsPanel />
        </TabsContent>
        <TabsContent value="categories" className="pt-4">
          <CategoriesPanel />
        </TabsContent>
      </Tabs>
    </ScreenFrame>
  );
}

function useCategoryLookups() {
  const c = useLookup("asset-categories");
  return { data: c.items, loading: c.loading, error: c.error };
}

function AssetsPanel() {
  return (
    <ResourceCrudScreen
      embedded
      path="/inventory"
      kind="assets"
      noun="asset"
      listLabel="Assets"
      useLookups={useCategoryLookups}
      fields={(cats) => [
        { name: "categoryId", label: "Category", kind: "select", required: true, options: cats.map((c) => ({ value: c.id, label: c.name })) },
        { name: "serialNumber", label: "Serial number", kind: "text" },
        { name: "condition", label: "Condition", kind: "select", required: true, options: CONDITIONS },
        { name: "warrantyUntil", label: "Warranty until", kind: "date", help: "Leave empty when there is no warranty." },
      ]}
      defaults={{ condition: "new" }}
      columns={(cats) => [
        { id: "category", header: "Category", accessorFn: (r: Asset) => cats.find((c) => c.id === r.categoryId)?.name ?? "Unknown category" },
        { id: "serial", header: "Serial", accessorFn: (r: Asset) => r.serialNumber ?? "None" },
        { id: "condition", header: "Condition", accessorFn: (r: Asset) => CONDITIONS.find((c) => c.value === r.condition)?.label ?? r.condition },
        { id: "warranty", header: "Warranty until", accessorFn: (r: Asset) => r.warrantyUntil ?? "None" },
      ]}
      archiveImpact={async (asset, ctx) => {
        const m = await ctx.api.resources.list(ctx.venueId, "maintenance", { status: "active", limit: 100 });
        const linked = m.items.filter((x) => x.assetId === asset.id);
        return { blocking: [], warnings: linked.length ? [`${linked.length} active maintenance window${linked.length === 1 ? " references" : "s reference"} this asset.`] : [] };
      }}
    />
  );
}

function CategoriesPanel() {
  return (
    <ResourceCrudScreen
      embedded
      path="/inventory"
      kind="asset-categories"
      noun="category"
      listLabel="Asset categories"
      useLookups={() => ({ data: null, loading: false, error: null })}
      fields={() => []}
      columns={() => []}
      archiveImpact={async (cat, ctx) => {
        const a = await ctx.api.resources.list(ctx.venueId, "assets", { status: "active", limit: 100 });
        const inCat = a.items.filter((x) => x.categoryId === cat.id);
        return { blocking: inCat.length ? [`${inCat.length} active asset${inCat.length === 1 ? "" : "s"} belong to this category. Archive or move them first.`] : [], warnings: [] };
      }}
    />
  );
}

const cell = (n: number | null) => (n === null ? <span className="text-foreground-muted">Not tracked</span> : n);

const STOCK_COLUMNS: ColumnDef<StockRow, unknown>[] = [
  { id: "name", header: "Item", accessorFn: (r) => r.name, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
  { id: "group", header: "Type", accessorFn: (r) => r.group },
  { id: "total", header: "Total", accessorFn: (r) => r.total },
  { id: "allocated", header: "Allocated", accessorFn: (r) => r.allocated ?? -1, cell: ({ row }) => cell(row.original.allocated) },
  { id: "maintenance", header: "Under maintenance", accessorFn: (r) => r.maintenance ?? -1, cell: ({ row }) => cell(row.original.maintenance) },
  { id: "available", header: "Available", accessorFn: (r) => r.available, cell: ({ row }) => <span className="font-semibold">{row.original.available}</span> },
];

function StockPanel() {
  const [range, setRange] = useState(() => {
    const now = new Date();
    return { from: isoToLocalInput(now.toISOString()), to: isoToLocalInput(new Date(now.getTime() + 2 * 3_600_000).toISOString()) };
  });
  const acc = useLookup("accessories");
  const cats = useLookup("asset-categories");
  const assets = useLookup("assets");
  const maint = useLookup("maintenance");
  const bookings = useBookings({ limit: 100 });
  const invalid = !range.from || !range.to || new Date(range.to) <= new Date(range.from);
  const loading = acc.loading || cats.loading || assets.loading || maint.loading || bookings.isPending;
  const error = acc.error ?? cats.error ?? assets.error ?? maint.error ?? bookings.error;
  const rows = useMemo(
    () =>
      invalid || loading || error
        ? []
        : computeStock({
            from: localInputToIso(range.from),
            to: localInputToIso(range.to),
            accessories: acc.items,
            categories: cats.items,
            assets: assets.items,
            bookings: holdingBookings(bookings.data?.items ?? [], 0),
            maintenance: maint.items,
          }),
    [invalid, loading, error, range, acc.items, cats.items, assets.items, bookings.data, maint.items],
  );
  return (
    <div className="flex flex-col gap-4">
      <form role="search" aria-label="Stock interval" onSubmit={(e) => e.preventDefault()} className="flex flex-wrap items-end gap-3 rounded-lg border bg-surface p-3">
        <FormField label="From">
          <Input type="datetime-local" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
        </FormField>
        <FormField label="To" error={invalid && range.from && range.to ? "The end must be after the start" : undefined}>
          <Input type="datetime-local" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
        </FormField>
      </form>
      {bookings.data?.nextCursor ? (
        <p role="status" className="text-sm text-tone-warning-fg">Allocation is based on the first 100 bookings. Narrow the interval if some are missing.</p>
      ) : null}
      {invalid ? (
        <p className="text-sm text-foreground-muted">Choose a valid interval to see stock.</p>
      ) : (
        <DataTable
          caption="Stock for the selected interval"
          columns={STOCK_COLUMNS}
          data={rows}
          getRowId={(r) => `${r.group}-${r.id}`}
          loading={loading}
          error={error}
          onRetry={() => void bookings.refetch()}
          emptyTitle="No stock items yet"
          emptyDescription="Add accessories or asset categories to see availability."
        />
      )}
      <p className="text-xs text-foreground-muted">Accessories are allocated by bookings. Assets are reduced by maintenance windows. A column shows Not tracked where the backend does not link that kind of stock.</p>
    </div>
  );
}
