import { describe, expect, it } from "vitest";
import { emptyProgram, programFormSchema, toProgramPayload } from "./program-form";

describe("loyalty program form", () => {
  it("accepts the defaults once named", () => {
    const v = { ...emptyProgram(), name: "Play 10 get 1" };
    expect(programFormSchema.safeParse(v).success).toBe(true);
    expect(toProgramPayload(v)).toMatchObject({ periodDays: 90, expiryDays: 60, paidMinutesThreshold: 600, rewardMinutes: 60 });
  });
  it("rejects zero, negative and fractional numbers", () => {
    for (const bad of ["0", "-5", "1.5", ""]) {
      expect(programFormSchema.safeParse({ ...emptyProgram(), name: "x", rewardMinutes: bad }).success).toBe(false);
    }
  });
});
