import { describe, expect, it } from "vitest";
import { gameAcceptsAccessory } from "./compat";

describe("gameAcceptsAccessory", () => {
  it("accepts anything when the game lists no accessories, and only the listed ones otherwise", () => {
    expect(gameAcceptsAccessory(undefined, "a")).toBe(true);
    expect(gameAcceptsAccessory({ compatibleAccessoryIds: [] }, "a")).toBe(true);
    expect(gameAcceptsAccessory({}, "a")).toBe(true);
    expect(gameAcceptsAccessory({ compatibleAccessoryIds: ["wheel"] }, "wheel")).toBe(true);
    expect(gameAcceptsAccessory({ compatibleAccessoryIds: ["wheel"] }, "controller")).toBe(false);
  });
});
