import { describe, expect, it } from "vitest";
import { draftFromValues, estimateConfigured, estimateQuote, validatePricing } from "./model";

const base = { ratePerHourMinor: 20000, currency: "INR" };

describe("pricing model", () => {
  it("loads sparse values and round trips valid drafts", () => {
    const d = draftFromValues(base);
    expect(d.rate).toBe("200.00");
    expect(d.durations).toEqual([]);
    const r = validatePricing(d);
    expect(r.errors).toEqual({});
    expect(r.values).toMatchObject({ ratePerHourMinor: 20000, durationTariffs: [], playerSurcharges: [] });
  });
  it("rejects a longer duration that costs less (monotonic)", () => {
    const d = draftFromValues({ ...base, durationTariffs: [{ minutes: 60, priceMinor: 20000 }, { minutes: 120, priceMinor: 15000 }] });
    const r = validatePricing(d);
    expect(r.values).toBeNull();
    expect(r.errors["durations.1.price"]).toMatch(/cannot cost less/);
  });
  it("rejects duplicates and decreasing player surcharges", () => {
    const d = draftFromValues({ ...base, durationTariffs: [{ minutes: 60, priceMinor: 1 }, { minutes: 60, priceMinor: 2 }], playerSurcharges: [{ players: 2, extraPerHourMinor: 5000 }, { players: 4, extraPerHourMinor: 1000 }] });
    const r = validatePricing(d);
    expect(r.errors["durations.1.minutes"]).toBe("Each duration can appear once");
    expect(r.errors["players.1.extra"]).toMatch(/cannot cost less per hour/);
  });
  it("sorts valid tariffs and flags bad amounts", () => {
    const d = draftFromValues({ ...base, durationTariffs: [{ minutes: 120, priceMinor: 30000 }, { minutes: 60, priceMinor: 20000 }] });
    expect(validatePricing(d).values?.durationTariffs.map((t) => t.minutes)).toEqual([60, 120]);
    d.rate = "abc";
    expect(validatePricing(d).errors.rate).toBeDefined();
  });
  it("estimates from an exact tariff or the prorated rate, with player surcharge", () => {
    const v = { ratePerHourMinor: 20000, currency: "INR", durationTariffs: [{ minutes: 120, priceMinor: 30000 }], playerSurcharges: [{ players: 3, extraPerHourMinor: 4000 }] };
    expect(estimateQuote(v, 2, 120).totalMinor).toBe(30000);
    expect(estimateQuote(v, 2, 30).totalMinor).toBe(10000);
    const withPlayers = estimateQuote(v, 4, 60);
    expect(withPlayers.lines).toHaveLength(2);
    expect(withPlayers.totalMinor).toBe(24000);
  });
  it("estimates only configured durations when the backend does not prorate", () => {
    const v = { ratePerHourMinor: 20000, currency: "INR", durationTariffs: [{ minutes: 30, priceMinor: 12000 }], playerSurcharges: [] };
    expect(estimateConfigured(v, 60)?.totalMinor).toBe(20000);
    expect(estimateConfigured(v, 30)?.totalMinor).toBe(12000);
    expect(estimateConfigured(v, 45)).toBeNull();
  });
});
