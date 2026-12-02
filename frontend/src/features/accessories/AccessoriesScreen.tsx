"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import type { Accessory } from "@/lib/api/schemas";

const PRICING = [
  { value: "free", label: "Included free" },
  { value: "addon", label: "Priced as an add-on" },
  { value: "own", label: "Has its own price" },
];

export function AccessoriesScreen() {
  return (
    <ResourceCrudScreen
      path="/accessories"
      kind="accessories"
      noun="accessory"
      useLookups={() => ({ data: null, loading: false, error: null })}
      fields={() => [
        { name: "stockTotal", label: "Total stock", kind: "integer", required: true, min: 0, max: 100000, help: "Cannot go below the quantity already allocated to upcoming bookings." },
        { name: "pricingMode", label: "Pricing mode", kind: "select", required: true, options: PRICING },
      ]}
      columns={() => [
        { id: "stock", header: "Total stock", accessorFn: (r: Accessory) => r.stockTotal },
        { id: "pricing", header: "Pricing", accessorFn: (r: Accessory) => PRICING.find((p) => p.value === r.pricingMode)?.label ?? r.pricingMode },
      ]}
      defaults={{ pricingMode: "addon" }}
      validate={(values, ctx, entity) => {
        if (!entity) return null;
        const next = Number(values.stockTotal);
        const allocated = ctx.bookings.filter((b) => b.accessoryId === entity.id).length;
        if (next < allocated) {
          return { stockTotal: `${allocated} are allocated to upcoming bookings. Total stock cannot be below ${allocated}.` };
        }
        return null;
      }}
      archiveImpact={async (acc, ctx) => {
        const upcoming = ctx.bookings.filter((b) => b.accessoryId === acc.id);
        return {
          blocking: upcoming.length ? [`${upcoming.length} upcoming booking${upcoming.length === 1 ? "" : "s"} include this accessory. Change or cancel them first.`] : [],
          warnings: [],
        };
      }}
    />
  );
}
