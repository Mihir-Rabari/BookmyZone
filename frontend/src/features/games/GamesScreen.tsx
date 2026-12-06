"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { useLookup } from "@/features/resource-kit/lookups";
import type { Game } from "@/lib/api/schemas";
import { useExtraPriceForm } from "@/features/pricing/extra-price-form";

const PRICING = [
  { value: "addon", label: "Add-on: price is added on top of the station rate" },
  { value: "own", label: "Own price: charged at its own price" },
];

function useGameLookups() {
  const t = useLookup("station-types");
  const a = useLookup("accessories");
  const st = useLookup("stations");
  return { data: { types: t.items, accessories: a.items, stations: st.items }, loading: t.loading || a.loading || st.loading, error: t.error ?? a.error ?? st.error };
}

export function GamesScreen({ embedded }: { embedded?: boolean } = {}) {
  const price = useExtraPriceForm("game");
  return (
    <ResourceCrudScreen
      embedded={embedded}
      path="/games"
      kind="games"
      noun="game"
      useLookups={useGameLookups}
      defaults={{ pricingMode: "addon" }}
      validate={(values, _ctx, entity) => price.validate(values, Boolean(entity))}
      entityValues={(g) => price.entityValues(g)}
      afterSave={price.afterSave}
      fields={({ types, accessories, stations }) => [
        { name: "compatibleStationTypeIds", label: "Compatible station types", kind: "multiselect", required: true, options: types.map((t) => ({ value: t.id, label: t.name })), help: "The game can only be booked on stations of these types." },
        { name: "compatibleStationIds", label: "Only these stations (optional)", kind: "multiselect", options: stations.map((s) => ({ value: s.id, label: `${s.name} (${types.find((t) => t.id === s.stationTypeId)?.name ?? "Unknown type"})` })), help: "Leave empty to allow every station of the chosen types. Pick some and the game is limited to those stations, within the chosen types." },
        { name: "compatibleAccessoryIds", label: "Works with accessories", kind: "multiselect", options: accessories.map((a) => ({ value: a.id, label: a.name })), help: "Leave empty to allow any accessory that fits the station. Pick some and only those can be booked with this game." },
        { name: "pricingMode", label: "Pricing mode", kind: "select", required: true, options: PRICING, help: "Add-on or own price: set the hour and 30 minute price below." },
        ...price.fields,
      ]}
      columns={({ types, accessories, stations }) => [
        {
          id: "compat",
          header: "Compatible with",
          accessorFn: (r: Game) => r.compatibleStationTypeIds.map((id) => types.find((t) => t.id === id)?.name ?? "Unknown type").join(", ") || "No station types",
        },
        {
          id: "onlyStations",
          header: "Only stations",
          accessorFn: (r: Game) => (r.compatibleStationIds?.length ? r.compatibleStationIds.map((id) => stations.find((s) => s.id === id)?.name ?? "Unknown station").join(", ") : "All of those types"),
        },
        {
          id: "accessories",
          header: "Accessories",
          accessorFn: (r: Game) => (r.compatibleAccessoryIds?.length ? r.compatibleAccessoryIds.map((id) => accessories.find((a) => a.id === id)?.name ?? "Unknown accessory").join(", ") : "Any that fit"),
        },
        { id: "pricing", header: "Pricing", accessorFn: (r: Game) => PRICING.find((p) => p.value === r.pricingMode)?.label.split(":")[0] ?? "Add-on" },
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
