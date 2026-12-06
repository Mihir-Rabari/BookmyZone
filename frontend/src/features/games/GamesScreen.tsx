"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { useLookup } from "@/features/resource-kit/lookups";
import type { Game } from "@/lib/api/schemas";

const PRICING = [
  { value: "addon", label: "Add-on: price is added on top of the station rate" },
  { value: "own", label: "Own price: charged at its own price" },
];
const NO_POOL = "none";

function useGameLookups() {
  const t = useLookup("station-types");
  const p = useLookup("loyalty-pools");
  const a = useLookup("accessories");
  return { data: { types: t.items, pools: p.items, accessories: a.items }, loading: t.loading || p.loading || a.loading, error: t.error ?? p.error ?? a.error };
}

export function GamesScreen({ embedded }: { embedded?: boolean } = {}) {
  return (
    <ResourceCrudScreen
      embedded={embedded}
      path="/games"
      kind="games"
      noun="game"
      useLookups={useGameLookups}
      defaults={{ pricingMode: "addon", loyaltyPoolId: NO_POOL }}
      fields={({ types, pools, accessories }) => [
        { name: "compatibleStationTypeIds", label: "Compatible station types", kind: "multiselect", required: true, options: types.map((t) => ({ value: t.id, label: t.name })), help: "The game can only be booked on stations of these types." },
        { name: "compatibleAccessoryIds", label: "Works with accessories", kind: "multiselect", options: accessories.map((a) => ({ value: a.id, label: a.name })), help: "Leave empty to allow any accessory that fits the station. Pick some and only those can be booked with this game." },
        { name: "pricingMode", label: "Pricing mode", kind: "select", required: true, options: PRICING, help: "Set the price in the price section below." },
        { name: "loyaltyPoolId", label: "Loyalty pool", kind: "select", nullValue: NO_POOL, options: [{ value: NO_POOL, label: "No loyalty pool" }, ...pools.map((p) => ({ value: p.id, label: p.name }))], help: "Hours played on this game count towards this pool." },
      ]}
      columns={({ types, pools, accessories }) => [
        {
          id: "compat",
          header: "Compatible with",
          accessorFn: (r: Game) => r.compatibleStationTypeIds.map((id) => types.find((t) => t.id === id)?.name ?? "Unknown type").join(", ") || "No station types",
        },
        {
          id: "accessories",
          header: "Accessories",
          accessorFn: (r: Game) => (r.compatibleAccessoryIds?.length ? r.compatibleAccessoryIds.map((id) => accessories.find((a) => a.id === id)?.name ?? "Unknown accessory").join(", ") : "Any that fit"),
        },
        { id: "pricing", header: "Pricing", accessorFn: (r: Game) => PRICING.find((p) => p.value === r.pricingMode)?.label.split(":")[0] ?? "Add-on" },
        { id: "pool", header: "Loyalty pool", accessorFn: (r: Game) => pools.find((p) => p.id === r.loyaltyPoolId)?.name ?? "None" },
      ]}
      archiveImpact={async (game, ctx) => {
        const upcoming = ctx.bookings.filter((b) => b.gameId === game.id);
        return {
          blocking: [],
          warnings: upcoming.length ? [`${upcoming.length} upcoming booking${upcoming.length === 1 ? "" : "s"} already include this game and keep it.`] : [],
        };
      }}
    />
  );
}
