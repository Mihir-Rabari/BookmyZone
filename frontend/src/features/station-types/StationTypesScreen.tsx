"use client";

import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import type { StationType } from "@/lib/api/schemas";

export function StationTypesScreen() {
  return (
    <ResourceCrudScreen
      path="/station-types"
      kind="station-types"
      noun="station type"
      useLookups={() => ({ data: null, loading: false, error: null })}
      fields={() => [
        { name: "capacity", label: "Default player capacity", kind: "integer", required: true, min: 1, max: 100 },
        { name: "description", label: "Description", kind: "textarea", placeholder: "What kind of station is this?" },
      ]}
      columns={() => [
        { id: "capacity", header: "Capacity", accessorFn: (r: StationType) => r.capacity },
        { id: "description", header: "Description", accessorFn: (r: StationType) => r.description ?? "None" },
      ]}
      archiveImpact={async (type, ctx) => {
        const [stations, games] = await Promise.all([
          ctx.api.resources.list(ctx.venueId, "stations", { status: "active", limit: 100 }),
          ctx.api.resources.list(ctx.venueId, "games", { status: "active", limit: 100 }),
        ]);
        const using = stations.items.filter((s) => s.stationTypeId === type.id);
        const onlyHere = games.items.filter((g) => g.compatibleStationTypeIds.length === 1 && g.compatibleStationTypeIds[0] === type.id);
        return {
          blocking: using.length ? [`${using.length} active station${using.length === 1 ? "" : "s"} use this type: ${using.map((s) => s.name).join(", ")}. Archive or reassign them first.`] : [],
          warnings: onlyHere.length ? [`${onlyHere.length} game${onlyHere.length === 1 ? " is" : "s are"} only compatible with this type: ${onlyHere.map((g) => g.name).join(", ")}.`] : [],
        };
      }}
    />
  );
}
