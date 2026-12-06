import type { Game } from "@/lib/api/schemas";

/**
 * A game with no accessories listed accepts any accessory that fits the station; once it lists some, only those can be booked
 * with it. Mirrors the backend rule (booking-context.service), which refuses the rest with INCOMPATIBLE_ACCESSORY.
 */
export function gameAcceptsAccessory(game: Pick<Game, "compatibleAccessoryIds"> | null | undefined, accessoryId: string): boolean {
  const ids = game?.compatibleAccessoryIds;
  return !game || !ids || ids.length === 0 || ids.includes(accessoryId);
}

/**
 * Whether a game or accessory can be used on a station: the station is picked on its own, or any of its station types is picked whole (a station can count as several types). Bookings are made
 * on stations, so this is the one rule everything uses. An item with no lists at all (an old record) has no restriction.
 */
export function fitsStation(
  item: { compatibleStationTypeIds?: string[]; compatibleStationIds?: string[] } | null | undefined,
  station: { id: string; stationTypeId: string; extraStationTypeIds?: string[] },
): boolean {
  if (!item) return true;
  if (item.compatibleStationTypeIds === undefined && item.compatibleStationIds === undefined) return true;
  return Boolean(item.compatibleStationIds?.includes(station.id) || [station.stationTypeId, ...(station.extraStationTypeIds ?? [])].some((t) => item.compatibleStationTypeIds?.includes(t)));
}

/** "Console lounge (all stations), PC 2": the whole station types and the single stations an item works on. */
export function describeCompat(
  item: { compatibleStationTypeIds?: string[]; compatibleStationIds?: string[] },
  typeName: (id: string) => string,
  stationName: (id: string) => string,
): string {
  if (item.compatibleStationTypeIds === undefined && item.compatibleStationIds === undefined) return "Any station";
  const parts = [...(item.compatibleStationTypeIds ?? []).map((id) => `${typeName(id)} (all stations)`), ...(item.compatibleStationIds ?? []).map(stationName)];
  return parts.join(", ") || "No stations";
}
