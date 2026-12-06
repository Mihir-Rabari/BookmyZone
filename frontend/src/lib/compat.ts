import type { Game } from "@/lib/api/schemas";

/**
 * A game with no accessories listed accepts any accessory that fits the station; once it lists some, only those can be booked
 * with it. Mirrors the backend rule (booking-context.service), which refuses the rest with INCOMPATIBLE_ACCESSORY.
 */
export function gameAcceptsAccessory(game: Pick<Game, "compatibleAccessoryIds"> | null | undefined, accessoryId: string): boolean {
  const ids = game?.compatibleAccessoryIds;
  return !game || !ids || ids.length === 0 || ids.includes(accessoryId);
}
