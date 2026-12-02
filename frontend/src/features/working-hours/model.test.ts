import { describe, expect, it } from "vitest";
import { draftFromValues, isOvernight, validateHours } from "./model";

describe("working hours model", () => {
  it("treats missing days as closed and keeps the rest", () => {
    const d = draftFromValues({ monday: { open: "10:00", close: "23:00" } });
    expect(d.days.monday.closed).toBe(false);
    expect(d.days.tuesday.closed).toBe(true);
  });
  it("detects overnight hours and accepts them", () => {
    const d = draftFromValues({ friday: { open: "18:00", close: "02:00" } });
    expect(isOvernight(d.days.friday)).toBe(true);
    expect(validateHours(d).values?.friday).toEqual({ open: "18:00", close: "02:00" });
    expect(validateHours(d).values?.tuesday).toEqual({ closed: true });
  });
  it("validates times, holidays and closures", () => {
    const d = draftFromValues({ monday: { open: "10:00", close: "10:00" } });
    d.holidays = [{ date: "2026-01-26", name: "" }, { date: "2026-01-26", name: "Republic Day" }];
    d.closures = [{ from: "2026-02-10", to: "2026-02-01", reason: "" }];
    const { errors, values } = validateHours(d);
    expect(values).toBeNull();
    expect(errors["monday.close"]).toMatch(/differ/);
    expect(errors["holidays.0.name"]).toBeDefined();
    expect(errors["holidays.1.date"]).toMatch(/already listed/);
    expect(errors["closures.0.to"]).toMatch(/before/);
    expect(errors["closures.0.reason"]).toBeDefined();
  });
});
