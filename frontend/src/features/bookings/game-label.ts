/**
 * Text for the Game column: "Valorant (2 players)", or "No game (2 players)" when the booking has none.
 * Never prints the word "null".
 */
export function gameLabel(gameName: string | null | undefined, players: number): string {
  const name = gameName && gameName.trim() ? gameName : "No game";
  return `${name} (${players} ${players === 1 ? "player" : "players"})`;
}
