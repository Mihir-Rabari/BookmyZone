import { describe, expect, it } from "vitest";
import { createApiClient } from "../client";
import { createMockTransport } from "./index";

const api = () => createApiClient(createMockTransport({ authenticated: true }));
const start = () => new Date(Date.now() + 3 * 86_400_000).toISOString();
const base = { customerId: "c-1", stationId: "st-2", players: 2, gameId: "g-2" };

describe("mock quote policy", () => {
  it("U-1: prices the reserved duration at the exact tariff, 20000 per hour", async () => {
    const q = await api().quotes.create("v-1", { ...base, startAt: start(), durationMinutes: 90 });
    expect(q.lines[0].amount.amountMinor).toBe("30000");
    expect(q.total.amountMinor).toBe("30000");
  });

  it("U-1: refuses a duration the tariff cannot price exactly instead of rounding", async () => {
    // 20000 per hour at 7 minutes is 2333.33 paise
    await expect(api().quotes.create("v-1", { ...base, startAt: start(), durationMinutes: 7 })).rejects.toMatchObject({ status: 400, code: "INVALID_DURATION" });
  });

  it("U-7: reward minutes reduce the eligible station line only, not the accessory", async () => {
    const q = await api().quotes.create("v-1", { ...base, accessoryId: "a-1", startAt: start(), durationMinutes: 60, rewardSelection: "30" });
    expect(q.lines[0]).toMatchObject({ rewardMinutes: 30, paidMinutes: 30, discount: { amountMinor: "10000" } });
    expect(q.lines[1].rewardMinutes).toBeUndefined();
    expect(q.total.amountMinor).toBe(String(20000 - 10000 + 5000));
  });

  it("refuses more reward minutes than the balance or the duration", async () => {
    await expect(api().quotes.create("v-1", { ...base, startAt: start(), durationMinutes: 120, rewardSelection: "90" })).rejects.toMatchObject({ code: "REWARD_BALANCE_CONFLICT" });
    await expect(api().quotes.create("v-1", { ...base, startAt: start(), durationMinutes: 30, rewardSelection: "45" })).rejects.toMatchObject({ code: "REWARD_BALANCE_CONFLICT" });
  });
});
