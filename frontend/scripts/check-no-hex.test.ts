import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without types
import { findHexViolations } from "./check-no-hex.mjs";

describe("no raw hex colors outside the token source", () => {
  it("finds none", () => {
    expect(findHexViolations()).toEqual([]);
  });
});
