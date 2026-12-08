"use client";

import { useMemo } from "react";
import { useResourceList } from "@/lib/query/hooks";
import type { CheckOption } from "./MultiCheck";

const toOptions = (items?: { id: string; name: string }[]): CheckOption[] => (items ?? []).map((i) => ({ value: i.id, label: i.name }));

/** Active stations, station types, games and accessories as options for predicates and previews. */
export function useRuleOptions() {
  const params = { status: "active", limit: 100 };
  const types = useResourceList("station-types", params);
  const stations = useResourceList("stations", params);
  const games = useResourceList("games", params);
  const accessories = useResourceList("accessories", params);
  const loading = types.isPending || stations.isPending || games.isPending || accessories.isPending;
  const error = types.error ?? stations.error ?? games.error ?? accessories.error;
  return useMemo(
    () => ({
      loading,
      error,
      refetch: () => Promise.all([types.refetch(), stations.refetch(), games.refetch(), accessories.refetch()]),
      stationTypes: toOptions(types.data?.items),
      stations: toOptions(stations.data?.items),
      games: toOptions(games.data?.items),
      accessories: toOptions(accessories.data?.items),
    }),
    // The query objects change identity every render; their data, loading and error values are the stable inputs. `refetch` is a stable method of each query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loading, error, types.data, stations.data, games.data, accessories.data],
  );
}
