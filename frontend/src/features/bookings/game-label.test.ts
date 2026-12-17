import { describe, expect, it } from "vitest";
import { gameLabel } from "./game-label";

describe("gameLabel", () => {
  it("shows the game and the player count", () => {
    expect(gameLabel("Valorant", 2)).toBe("Valorant (2 players)");
    expect(gameLabel("FIFA", 1)).toBe("FIFA (1 player)");
  });
  it("never prints null when the booking has no game", () => {
    expect(gameLabel(null, 3)).toBe("No game (3 players)");
    expect(gameLabel(undefined, 1)).toBe("No game (1 player)");
    expect(gameLabel("  ", 2)).not.toMatch(/null/);
  });
});
