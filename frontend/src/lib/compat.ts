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
 * Whether a game or accessory can be used on a station: its station type is covered, and when it is limited to specific stations,
 * that station is one of them. Mirrors the backend (game_station / accessory_station links).
 */
export function fitsStation(
  item: { compatibleStationTypeIds?: string[]; compatibleStationIds?: string[] } | null | undefined,
  station: { id: string; stationTypeId: string },
): boolean {
  if (!item) return true;
  if (item.compatibleStationIds && item.compatibleStationIds.length > 0) return item.compatibleStationIds.includes(station.id);
  return !item.compatibleStationTypeIds || item.compatibleStationTypeIds.includes(station.stationTypeId);
}
