"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { useLookup } from "@/features/resource-kit/lookups";
import { minorToMajor } from "@/features/config-kit/minor";
import type { Bundle } from "@/lib/api/schemas";

function useBundleLookups() {
  const s = useLookup("stations");
  return { data: s.items, loading: s.loading, error: s.error };
}

/** Bundles: several stations booked together for one price, chosen from a multi-select of stations. */
export function BundlesScreen({ embedded }: { embedded?: boolean } = {}) {
  return (
    <ResourceCrudScreen
      embedded={embedded}
      path="/pricing"
      kind="bundles"
      noun="bundle"
      useLookups={useBundleLookups}
      fields={(stations) => [
        { name: "stationIds", label: "Stations in the bundle", kind: "multiselect", required: true, options: stations.map((s) => ({ value: s.id, label: s.name })), help: "Pick at least two stations. The bundle is offered only while every one of them is free." },
        { name: "playerCount", label: "Players", kind: "integer", required: true, min: 1, max: 100, help: "Total players the bundle is priced for." },
        { name: "ratePerHourMinor", label: "Price per hour", kind: "money", required: true },
        { name: "halfHourPriceMinor", label: "30 minute price", kind: "money", help: "Leave blank and a 30 minute booking of this bundle is not allowed." },
        { name: "allowAccessory", label: "Accessories can be added to this bundle", kind: "checkbox" },
      ]}
      columns={(stations) => [
        { id: "stations", header: "Stations", accessorFn: (r: Bundle) => r.stationIds.map((id) => stations.find((s) => s.id === id)?.name ?? "Unknown station").join(", ") },
        { id: "players", header: "Players", accessorFn: (r: Bundle) => r.playerCount },
        { id: "rate", header: "Per hour", accessorFn: (r: Bundle) => minorToMajor(r.ratePerHourMinor) },
        { id: "half", header: "30 minutes", accessorFn: (r: Bundle) => (r.halfHourPriceMinor === null ? "Not bookable" : minorToMajor(r.halfHourPriceMinor)) },
      ]}
      defaults={{ allowAccessory: false }}
      validate={(values) => (Array.isArray(values.stationIds) && values.stationIds.length < 2 ? { stationIds: "Pick at least two stations" } : null)}
    />
  );
}
