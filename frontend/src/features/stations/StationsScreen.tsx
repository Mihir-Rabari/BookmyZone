"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { useLookup } from "@/features/resource-kit/lookups";
import type { Station } from "@/lib/api/schemas";
import { useExtraPriceForm } from "@/features/pricing/extra-price-form";

function useStationLookups() {
  const t = useLookup("station-types");
  return { data: t.items, loading: t.loading, error: t.error };
}

export function StationsScreen({ embedded }: { embedded?: boolean } = {}) {
  const price = useExtraPriceForm("station");
  return (
    <ResourceCrudScreen
      embedded={embedded}
      path="/stations"
      kind="stations"
      noun="station"
      useLookups={useStationLookups}
      fields={(types) => [
        { name: "stationTypeId", label: "Station type", kind: "select", required: true, options: types.map((t) => ({ value: t.id, label: t.name })), help: "Defines which games can run here." },
        { name: "capacity", label: "Player capacity", kind: "integer", required: true, min: 1, max: 100 },
        { name: "online", label: "Online and bookable", kind: "checkbox" },
        ...price.fields,
      ]}
      columns={(types) => [
        { id: "type", header: "Type", accessorFn: (r: Station) => types.find((t) => t.id === r.stationTypeId)?.name ?? "Unknown type" },
        { id: "capacity", header: "Capacity", accessorFn: (r: Station) => r.capacity },
        { id: "online", header: "Availability", accessorFn: (r: Station) => (r.online ? "Online" : "Offline") },
      ]}
      defaults={{ online: true }}
      validate={(values, _ctx, entity) => price.validate(values, Boolean(entity))}
      entityValues={(st) => price.entityValues(st)}
      afterSave={price.afterSave}
      archiveImpact={async (station, ctx) => {
        const upcoming = ctx.bookings.filter((b) => b.stationId === station.id);
        return {
          blocking: upcoming.length
            ? [`${upcoming.length} upcoming or live booking${upcoming.length === 1 ? "" : "s"} use ${station.name}. Shift or cancel them first (${upcoming.slice(0, 3).map((b) => b.customerName).join(", ")}${upcoming.length > 3 ? ", and more" : ""}).`]
            : [],
          warnings: [],
        };
      }}
    />
  );
}
