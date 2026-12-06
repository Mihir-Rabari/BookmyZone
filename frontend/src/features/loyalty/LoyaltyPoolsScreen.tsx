"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { useLookup } from "@/features/resource-kit/lookups";
import { useResourceMutations } from "@/lib/query/hooks";
import type { LoyaltyPool } from "@/lib/api/schemas";

function usePoolLookups() {
  const t = useLookup("station-types");
  const a = useLookup("accessories");
  const g = useLookup("games");
  return { data: { types: t.items, accessories: a.items, games: g.items }, loading: t.loading || a.loading || g.loading, error: t.error ?? a.error ?? g.error };
}

/** Loyalty pools: hours paid in a pool earn a reward. Station types and accessories can be excluded from earning. */
export function LoyaltyPoolsScreen({ embedded }: { embedded?: boolean } = {}) {
  const games = useResourceMutations("games");
  return (
    <ResourceCrudScreen
      embedded={embedded}
      entityValues={(pool, { games: all }) => ({ gameIds: all.filter((g) => g.loyaltyPoolId === pool.id).map((g) => g.id) })}
      afterSave={async ({ saved, values, lookups }) => {
        // A game belongs to one pool: picking it here moves it, unpicking it removes it from this pool.
        const picked = new Set(Array.isArray(values.gameIds) ? values.gameIds : []);
        for (const g of lookups.games) {
          const inPool = g.loyaltyPoolId === saved.id;
          if (picked.has(g.id) === inPool) continue;
          await games.update.mutateAsync({ id: g.id, patch: { loyaltyPoolId: picked.has(g.id) ? saved.id : null }, expectedVersion: g.version });
        }
      }}
      path="/pricing"
      kind="loyalty-pools"
      noun="loyalty pool"
      useLookups={usePoolLookups}
      fields={({ types, accessories, games: allGames }) => [
        { name: "thresholdHours", label: "Paid hours needed", kind: "integer", required: true, min: 1, max: 1000, help: "Hours a customer pays for in this pool to earn one reward." },
        { name: "rewardHours", label: "Reward hours", kind: "integer", required: true, min: 1, max: 1000 },
        { name: "repeatsPerMonth", label: "Rewards per month", kind: "integer", min: 1, max: 100, help: "Blank means no monthly limit." },
        { name: "gameIds", label: "Games in this pool", kind: "multiselect", local: true, options: allGames.map((g) => ({ value: g.id, label: g.name })), help: "Paid hours on these games count towards this pool, and its reward can only be used on them. A game belongs to one pool, so picking one here moves it from its current pool. Pick none to cover no game yet." },
        { name: "excludedStationTypeIds", label: "Excluded station types", kind: "multiselect", options: types.map((t) => ({ value: t.id, label: t.name })), help: "Time on these station types does not count towards the reward." },
        { name: "excludedAccessoryIds", label: "Excluded accessories", kind: "multiselect", options: accessories.map((a) => ({ value: a.id, label: a.name })), help: "Time with these accessories does not count towards the reward." },
      ]}
      columns={({ types, accessories, games: allGames }) => [
        { id: "rule", header: "Rule", accessorFn: (r: LoyaltyPool) => `${r.thresholdHours} paid hours earn ${r.rewardHours} free` },
        { id: "games", header: "Games", accessorFn: (r: LoyaltyPool) => allGames.filter((g) => g.loyaltyPoolId === r.id).map((g) => g.name).join(", ") || "No games" },
        { id: "repeats", header: "Per month", accessorFn: (r: LoyaltyPool) => (r.repeatsPerMonth === null ? "No limit" : r.repeatsPerMonth) },
        { id: "excl", header: "Excluded", accessorFn: (r: LoyaltyPool) => [...r.excludedStationTypeIds.map((id) => types.find((t) => t.id === id)?.name ?? "Unknown type"), ...r.excludedAccessoryIds.map((id) => accessories.find((a) => a.id === id)?.name ?? "Unknown accessory")].join(", ") || "None" },
      ]}
    />
  );
}
