"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { useLookup } from "@/features/resource-kit/lookups";
import type { Game } from "@/lib/api/schemas";

function useGameLookups() {
  const t = useLookup("station-types");
  return { data: t.items, loading: t.loading, error: t.error };
}

export function GamesScreen({ embedded }: { embedded?: boolean } = {}) {
  return (
    <ResourceCrudScreen
      embedded={embedded}
      path="/games"
      kind="games"
      noun="game"
      useLookups={useGameLookups}
      fields={(types) => [
        { name: "compatibleStationTypeIds", label: "Compatible station types", kind: "multiselect", required: true, options: types.map((t) => ({ value: t.id, label: t.name })), help: "The game can only be booked on stations of these types." },
      ]}
      columns={(types) => [
        {
          id: "compat",
          header: "Compatible with",
          accessorFn: (r: Game) => r.compatibleStationTypeIds.map((id) => types.find((t) => t.id === id)?.name ?? "Unknown type").join(", ") || "No station types",
        },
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
