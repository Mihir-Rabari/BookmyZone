import { describe, expect, it } from "vitest";
import { draftFromValues, estimateQuote, validatePricing } from "./model";

const base = { ratePerHourMinor: 20000, currency: "INR" };

describe("pricing model", () => {
  it("loads sparse values and round trips valid drafts", () => {
    const d = draftFromValues(base);
    expect(d.rate).toBe("200.00");
    expect(d.durations).toEqual([]);
    const r = validatePricing(d);
    expect(r.errors).toEqual({});
    expect(r.values).toMatchObject({ ratePerHourMinor: 20000, durationTariffs: [], playerPrices: [] });
  });
  it("rejects a longer duration that costs less (monotonic)", () => {
    const d = draftFromValues({ ...base, durationTariffs: [{ minutes: 60, priceMinor: 20000 }, { minutes: 120, priceMinor: 15000 }] });
    const r = validatePricing(d);
    expect(r.values).toBeNull();
    expect(r.errors["durations.1.price"]).toMatch(/cannot cost less/);
  });
  it("rejects duplicates and player prices that fall as players rise", () => {
    const d = draftFromValues({ ...base, durationTariffs: [{ minutes: 60, priceMinor: 1 }, { minutes: 60, priceMinor: 2 }], playerPrices: [{ players: 2, minutes: 60, priceMinor: 25000 }, { players: 4, minutes: 60, priceMinor: 21000 }, { players: 4, minutes: 60, priceMinor: 22000 }] });
    const r = validatePricing(d);
    expect(r.errors["durations.1.minutes"]).toBe("Each duration can appear once");
    expect(r.errors["players.1.price"]).toMatch(/cannot cost less for 60 minutes/);
    expect(r.errors["players.2.players"]).toMatch(/can appear once/);
  });
  it("accepts a player price for another duration without comparing it to a different duration", () => {
    const d = draftFromValues({ ...base, playerPrices: [{ players: 2, minutes: 60, priceMinor: 25000 }, { players: 4, minutes: 30, priceMinor: 9000 }] });
    expect(validatePricing(d).values?.playerPrices).toEqual([{ players: 2, minutes: 60, priceMinor: 25000 }, { players: 4, minutes: 30, priceMinor: 9000 }]);
  });
  it("sorts valid tariffs and flags bad amounts", () => {
    const d = draftFromValues({ ...base, durationTariffs: [{ minutes: 120, priceMinor: 30000 }, { minutes: 60, priceMinor: 20000 }] });
    expect(validatePricing(d).values?.durationTariffs.map((t) => t.minutes)).toEqual([60, 120]);
    d.rate = "abc";
    expect(validatePricing(d).errors.rate).toBeDefined();
  });
  it("estimates like the backend: a party price wins, the hourly rate is the 60 minute price, nothing is prorated", () => {
    const v = { ratePerHourMinor: 20000, currency: "INR", durationTariffs: [{ minutes: 30, priceMinor: 12000 }], playerPrices: [{ players: 4, minutes: 60, priceMinor: 28000 }] };
    expect(estimateQuote(v, 2, 60)?.totalMinor).toBe(20000);
    expect(estimateQuote(v, 4, 60)?.totalMinor).toBe(28000);
    expect(estimateQuote(v, 4, 30)?.totalMinor).toBe(12000);
    expect(estimateQuote(v, 2, 45)).toBeNull();
  });
});
