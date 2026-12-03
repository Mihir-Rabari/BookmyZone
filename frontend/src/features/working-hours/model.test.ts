import { describe, expect, it } from "vitest";
import { draftFromValues, isOvernight, validateHours } from "./model";

const win = (open: string, close: string) => ({ open, close });

describe("working hours model", () => {
  it("treats missing days as closed and keeps the rest", () => {
    const d = draftFromValues({ monday: { windows: [win("10:00", "23:00")] } });
    expect(d.days.monday.closed).toBe(false);
    expect(d.days.tuesday.closed).toBe(true);
  });
  it("detects overnight hours and accepts them", () => {
    const d = draftFromValues({ friday: { windows: [win("18:00", "02:00")] } });
    expect(isOvernight(d.days.friday.windows[0])).toBe(true);
    expect(validateHours(d).values?.friday).toEqual({ windows: [win("18:00", "02:00")] });
    expect(validateHours(d).values?.tuesday).toEqual({ closed: true });
  });
  it("keeps several windows per day in time order", () => {
    const d = draftFromValues({ monday: { windows: [win("17:00", "22:00"), win("09:00", "13:00")] } });
    expect(validateHours(d).values?.monday).toEqual({ windows: [win("09:00", "13:00"), win("17:00", "22:00")] });
  });
  it("rejects overlapping windows, including an overnight window into the next day and Sunday into Monday", () => {
    const same = draftFromValues({ monday: { windows: [win("09:00", "13:00"), win("12:00", "15:00")] } });
    expect(validateHours(same).errors["monday.1.open"]).toMatch(/overlap/);
    const overnight = draftFromValues({ monday: { windows: [win("20:00", "02:00")] }, tuesday: { windows: [win("01:00", "05:00")] } });
    expect(validateHours(overnight).values).toBeNull();
    const wrap = draftFromValues({ sunday: { windows: [win("22:00", "03:00")] }, monday: { windows: [win("02:00", "04:00")] } });
    expect(validateHours(wrap).values).toBeNull();
    const touching = draftFromValues({ monday: { windows: [win("09:00", "13:00"), win("13:00", "15:00")] } });
    expect(validateHours(touching).errors).toEqual({});
  });
  it("validates times, holidays and closures", () => {
    const d = draftFromValues({ monday: { windows: [win("10:00", "10:00")] } });
    d.holidays = [{ date: "2026-01-26", name: "" }, { date: "2026-01-26", name: "Republic Day" }];
    d.closures = [{ from: "2026-02-10", to: "2026-02-01", reason: "" }];
    const { errors, values } = validateHours(d);
    expect(values).toBeNull();
    expect(errors["monday.0.close"]).toMatch(/differ/);
    expect(errors["holidays.0.name"]).toBeDefined();
    expect(errors["holidays.1.date"]).toMatch(/already listed/);
    expect(errors["closures.0.to"]).toMatch(/before/);
    expect(errors["closures.0.reason"]).toBeDefined();
  });
});
