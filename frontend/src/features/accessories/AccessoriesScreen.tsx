"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { useLookup } from "@/features/resource-kit/lookups";
import type { Accessory } from "@/lib/api/schemas";
import { describeCompat } from "@/lib/compat";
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
        { name: "compatibleStationTypeIds", label: "Station types (all their stations)", kind: "multiselect", options: types.map((t) => ({ value: t.id, label: t.name })), help: "Every station of a type ticked here can use the accessory. Bookings are made on stations, so this is a shortcut for ticking all of them." },
        { name: "compatibleStationIds", label: "Individual stations", kind: "multiselect", options: stations.map((s) => ({ value: s.id, label: `${s.name} (${types.find((t) => t.id === s.stationTypeId)?.name ?? "Unknown type"})` })), help: "Tick single stations to limit the accessory to them, with or without whole types above. Pick at least one type or station." },
        { name: "stockTotal", label: "Total stock", kind: "integer", required: true, min: 0, max: 100000, help: "Cannot go below the quantity already allocated to upcoming bookings." },
        { name: "pricingMode", label: "Pricing mode", kind: "select", required: true, options: PRICING.filter((p) => p.value !== "free"), help: "Add-on or own price: set the hour and 30 minute price below." },
        ...price.fields,
      ]}
      columns={({ types, stations }) => [
        { id: "compat", header: "Compatible with", accessorFn: (r: Accessory) => describeCompat(r, (id) => types.find((t) => t.id === id)?.name ?? "Unknown type", (id) => stations.find((x) => x.id === id)?.name ?? "Unknown station") },
        { id: "stock", header: "Total stock", accessorFn: (r: Accessory) => r.stockTotal },
        { id: "pricing", header: "Pricing", accessorFn: (r: Accessory) => PRICING.find((p) => p.value === r.pricingMode)?.label ?? r.pricingMode },
      ]}
      defaults={{ pricingMode: "addon" }}
      entityValues={(a) => price.entityValues(a)}
      afterSave={price.afterSave}
      validate={(values, ctx, entity) => {
        const has = (k: string) => Array.isArray(values[k]) && (values[k] as unknown[]).length > 0;
        const priceErrors = { ...(entity || has("compatibleStationTypeIds") || has("compatibleStationIds") ? {} : { compatibleStationTypeIds: "Pick at least one station type or station" }), ...price.validate(values, Boolean(entity)) };
        if (Object.keys(priceErrors).length) return priceErrors;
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
