import { describe, expect, it } from "vitest";
import { checkPaidNow } from "../BookingWizardScreen";

describe("part payment (U-9)", () => {
  it("treats blank or the full total as a full payment", () => {
    expect(checkPaidNow("", "30000")).toEqual({ minor: null });
    expect(checkPaidNow("300", "30000")).toEqual({ minor: null });
  });
  it("returns the minor amount for a smaller payment", () => {
    expect(checkPaidNow("100.50", "30000")).toEqual({ minor: "10050" });
  });
  it("rejects zero, junk and amounts above the total", () => {
    for (const bad of ["0", "abc", "-5", "300.01"]) expect(checkPaidNow(bad, "30000").error, bad).toBeDefined();
  });
});
