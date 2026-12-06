import { describe, expect, it } from "vitest";
import { draftFromValues, estimateQuote, estimateSelection, removeTargetPlayerCount, setTargetPrice, targetPlayerCounts, validatePricing } from "./model";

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
    d.rate = "";
    expect(validatePricing(d).errors.rate).toBeUndefined();
    expect(validatePricing(d).values).not.toHaveProperty("ratePerHourMinor");
    d.rate = "";
    expect(validatePricing(d).errors.rate).toBeUndefined();
    expect(validatePricing(d).values).not.toHaveProperty("ratePerHourMinor");
  });
  it("estimates like the backend: a party price wins, the hourly rate is the 60 minute price, nothing is prorated", () => {
    const v = { ratePerHourMinor: 20000, currency: "INR", durationTariffs: [{ minutes: 30, priceMinor: 12000 }], playerPrices: [{ players: 4, minutes: 60, priceMinor: 28000 }] };
    expect(estimateQuote(v, 2, 60)?.totalMinor).toBe(20000);
    expect(estimateQuote(v, 4, 60)?.totalMinor).toBe(28000);
    expect(estimateQuote(v, 4, 30)?.totalMinor).toBe(12000);
    expect(estimateQuote(v, 2, 45)).toBeNull();
  });
});

describe("per station and extra prices", () => {
  const S = "st-1";
  it("round trips station lines and treats a missing 30 minute line as not bookable", () => {
    const d = draftFromValues({ ...base, targetLines: [{ targetKind: "station", targetId: S, mode: "base", players: 2, minutes: 60, priceMinor: 30000 }] });
    expect(d.targets).toEqual([{ kind: "station", targetId: S, mode: "base", players: "2", minutes: "60", price: "300.00" }]);
    const r = validatePricing(d);
    expect(r.values?.targetLines).toEqual([{ targetKind: "station", targetId: S, mode: "base", players: 2, minutes: 60, priceMinor: 30000 }]);
    expect(r.values?.targetLines?.some((l) => l.minutes === 30)).toBe(false);
  });
  it("sets, updates and clears a cell", () => {
    const key = { kind: "station" as const, targetId: S, mode: "base" as const, players: 1, minutes: 30 };
    let rows = setTargetPrice([], key, "150");
    expect(rows).toHaveLength(1);
    rows = setTargetPrice(rows, key, "160");
    expect(rows[0].price).toBe("160");
    expect(setTargetPrice(rows, key, " ")).toEqual([]);
  });
  it("lists party sizes and removes one", () => {
    const rows = setTargetPrice(setTargetPrice([], { kind: "station", targetId: S, mode: "base", players: 3, minutes: 60 }, "1"), { kind: "station", targetId: S, mode: "base", players: 0, minutes: 60 }, "2");
    expect(targetPlayerCounts(rows)).toEqual([0, 3]);
    expect(targetPlayerCounts(removeTargetPlayerCount(rows, 3))).toEqual([0]);
  });
  it("flags a bad amount and a duplicate", () => {
    const d = draftFromValues(base);
    d.targets = [
      { kind: "accessory", targetId: "a", mode: "addon", players: "0", minutes: "60", price: "abc" },
      { kind: "accessory", targetId: "b", mode: "own", players: "0", minutes: "60", price: "10" },
      { kind: "accessory", targetId: "b", mode: "own", players: "0", minutes: "60", price: "11" },
    ];
    const r = validatePricing(d);
    expect(r.errors["targets.0.price"]).toBeDefined();
    expect(r.errors["targets.2.price"]).toMatch(/twice/);
  });
});

describe("estimateSelection", () => {
  const v = {
    ratePerHourMinor: 20000, currency: "INR", durationTariffs: [], playerPrices: [],
    targetLines: [
      { targetKind: "station" as const, targetId: "s1", mode: "base" as const, players: 0, minutes: 60, priceMinor: 30000 },
      { targetKind: "game" as const, targetId: "g1", mode: "addon" as const, players: 0, minutes: 60, priceMinor: 5000 },
      { targetKind: "accessory" as const, targetId: "a1", mode: "own" as const, players: 0, minutes: 60, priceMinor: 2000 },
    ],
  };
  it("adds add-ons to the station price, falling back to the default grid", () => {
    const r = estimateSelection(v, { stationId: "s1", players: 1, minutes: 60, game: { id: "g1", name: "G", mode: "addon" }, accessories: [] }, "S");
    expect(r.ok && r.estimate.totalMinor).toBe(35000);
    const fallback = estimateSelection(v, { stationId: "s2", players: 1, minutes: 60, accessories: [] });
    expect(fallback.ok && fallback.estimate.totalMinor).toBe(20000);
  });
  it("an accessory priced on its own is the whole price, not added to the station", () => {
    const r = estimateSelection(v, { stationId: "s1", players: 1, minutes: 60, accessories: [{ id: "a1", name: "Wheel", mode: "own" }] }, "S");
    expect(r).toEqual({ ok: true, estimate: { lines: [{ label: "Wheel (own price)", amountMinor: 2000 }], totalMinor: 2000 } });
  });
  it("says why a duration cannot be priced instead of guessing", () => {
    const r = estimateSelection(v, { stationId: "s1", players: 1, minutes: 30, accessories: [] }, "S");
    expect(r).toEqual({ ok: false, reason: "No price is set for 30 minutes on S." });
  });
});
