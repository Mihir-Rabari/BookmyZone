"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { useLookup } from "@/features/resource-kit/lookups";
import type { Accessory } from "@/lib/api/schemas";
import { useExtraPriceForm } from "@/features/pricing/extra-price-form";

function useAccessoryLookups() {
  const t = useLookup("station-types");
  const st = useLookup("stations");
  return { data: { types: t.items, stations: st.items }, loading: t.loading || st.loading, error: t.error ?? st.error };
}

const PRICING = [
  { value: "addon", label: "Add-on: price is added on top of the station rate" },
  { value: "own", label: "Own price: charged at its own price" },
  { value: "free", label: "Included free (older setting)" },
];

export function AccessoriesScreen({ embedded }: { embedded?: boolean } = {}) {
  const price = useExtraPriceForm("accessory");
  return (
    <ResourceCrudScreen
      embedded={embedded}
      path="/accessories"
      kind="accessories"
      noun="accessory"
      useLookups={useAccessoryLookups}
      fields={({ types, stations }) => [
        { name: "compatibleStationTypeIds", label: "Compatible station types", kind: "multiselect", options: types.map((t) => ({ value: t.id, label: t.name })), help: "The accessory can only be booked on stations of these types. With none selected it cannot be booked." },
        { name: "compatibleStationIds", label: "Only these stations (optional)", kind: "multiselect", options: stations.map((s) => ({ value: s.id, label: `${s.name} (${types.find((t) => t.id === s.stationTypeId)?.name ?? "Unknown type"})` })), help: "Leave empty to allow every station of the chosen types. Pick some and the accessory is limited to those stations, within the chosen types." },
        { name: "stockTotal", label: "Total stock", kind: "integer", required: true, min: 0, max: 100000, help: "Cannot go below the quantity already allocated to upcoming bookings." },
        { name: "pricingMode", label: "Pricing mode", kind: "select", required: true, options: PRICING.filter((p) => p.value !== "free"), help: "Add-on or own price: set the hour and 30 minute price below." },
        ...price.fields,
      ]}
      columns={({ types, stations }) => [
        { id: "compat", header: "Compatible with", accessorFn: (r: Accessory) => (r.compatibleStationTypeIds ? r.compatibleStationTypeIds.map((id) => types.find((t) => t.id === id)?.name ?? "Unknown type").join(", ") || "No station types" : "Any station") },
        {
          id: "onlyStations",
          header: "Only stations",
          accessorFn: (r: Accessory) => (r.compatibleStationIds?.length ? r.compatibleStationIds.map((id) => stations.find((s) => s.id === id)?.name ?? "Unknown station").join(", ") : "All of those types"),
        },
        { id: "stock", header: "Total stock", accessorFn: (r: Accessory) => r.stockTotal },
        { id: "pricing", header: "Pricing", accessorFn: (r: Accessory) => PRICING.find((p) => p.value === r.pricingMode)?.label ?? r.pricingMode },
      ]}
      defaults={{ pricingMode: "addon" }}
      entityValues={(a) => price.entityValues(a)}
      afterSave={price.afterSave}
      validate={(values, ctx, entity) => {
        const priceErrors = price.validate(values, Boolean(entity));
        if (priceErrors) return priceErrors;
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
