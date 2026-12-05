"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { useLookup } from "@/features/resource-kit/lookups";
import type { LoyaltyPool } from "@/lib/api/schemas";

function usePoolLookups() {
  const t = useLookup("station-types");
  const a = useLookup("accessories");
  return { data: { types: t.items, accessories: a.items }, loading: t.loading || a.loading, error: t.error ?? a.error };
}

/** Loyalty pools: hours paid in a pool earn a reward. Station types and accessories can be excluded from earning. */
export function LoyaltyPoolsScreen({ embedded }: { embedded?: boolean } = {}) {
  return (
    <ResourceCrudScreen
      embedded={embedded}
      path="/pricing"
      kind="loyalty-pools"
      noun="loyalty pool"
      useLookups={usePoolLookups}
      fields={({ types, accessories }) => [
        { name: "thresholdHours", label: "Paid hours needed", kind: "integer", required: true, min: 1, max: 1000, help: "Hours a customer pays for in this pool to earn one reward." },
        { name: "rewardHours", label: "Reward hours", kind: "integer", required: true, min: 1, max: 1000 },
        { name: "repeatsPerMonth", label: "Rewards per month", kind: "integer", min: 1, max: 100, help: "Blank means no monthly limit." },
        { name: "excludedStationTypeIds", label: "Excluded station types", kind: "multiselect", options: types.map((t) => ({ value: t.id, label: t.name })), help: "Time on these station types does not count towards the reward." },
        { name: "excludedAccessoryIds", label: "Excluded accessories", kind: "multiselect", options: accessories.map((a) => ({ value: a.id, label: a.name })), help: "Time with these accessories does not count towards the reward." },
      ]}
      columns={({ types, accessories }) => [
        { id: "rule", header: "Rule", accessorFn: (r: LoyaltyPool) => `${r.thresholdHours} paid hours earn ${r.rewardHours} free` },
        { id: "repeats", header: "Per month", accessorFn: (r: LoyaltyPool) => (r.repeatsPerMonth === null ? "No limit" : r.repeatsPerMonth) },
        { id: "excl", header: "Excluded", accessorFn: (r: LoyaltyPool) => [...r.excludedStationTypeIds.map((id) => types.find((t) => t.id === id)?.name ?? "Unknown type"), ...r.excludedAccessoryIds.map((id) => accessories.find((a) => a.id === id)?.name ?? "Unknown accessory")].join(", ") || "None" },
      ]}
    />
  );
}
