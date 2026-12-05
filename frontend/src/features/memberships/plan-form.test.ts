import { describe, expect, it } from "vitest";
import { membershipRuleSchema } from "@/lib/api/schemas";
import { emptyPlan, emptyRule, minorToRupees, planFormSchema, planToForm, rupeesToMinor, toPlanPayload, type PlanFormValues } from "./plan-form";

const valid = (over: Partial<PlanFormValues> = {}): PlanFormValues => ({ ...emptyPlan(), name: "Gold", price: "999", ...over });

describe("money helpers", () => {
  it("converts rupees to minor units exactly", () => {
    expect(rupeesToMinor("999")).toBe("99900");
    expect(rupeesToMinor("999.5")).toBe("99950");
    expect(rupeesToMinor("0.07")).toBe("7");
    expect(rupeesToMinor("1.234")).toBeNull();
    expect(rupeesToMinor("-1")).toBeNull();
    expect(minorToRupees("99950")).toBe("999.50");
    expect(minorToRupees("99900")).toBe("999");
  });
});

describe("plan form validation", () => {
  it("accepts a plan with no rules and rejects missing basics", () => {
    expect(planFormSchema.safeParse(valid()).success).toBe(true);
    const r = planFormSchema.safeParse(valid({ name: " ", price: "abc", validityDays: "0", priority: "-1" }));
    expect(r.success).toBe(false);
    const paths = r.success ? [] : r.error.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["name", "price", "validityDays", "priority"]));
  });

  it("never allows an unlimited plan: validity is bounded", () => {
    expect(planFormSchema.safeParse(valid({ validityDays: "99999" })).success).toBe(false);
  });

  it("flags the same resource as both included and excluded", () => {
    const rule = { ...emptyRule(), name: "r", minutes: "60", gameIds: ["g-1"], excludeGameIds: ["g-1"] };
    const r = planFormSchema.safeParse(valid({ rules: [rule] }));
    expect(r.success).toBe(false);
    expect(r.success ? "" : r.error.issues[0].message).toMatch(/both included and excluded/);
  });

  it("requires both time bounds, in order", () => {
    const base = { ...emptyRule(), name: "r", minutes: "60" };
    expect(planFormSchema.safeParse(valid({ rules: [{ ...base, startTime: "10:00" }] })).success).toBe(false);
    expect(planFormSchema.safeParse(valid({ rules: [{ ...base, startTime: "18:00", endTime: "10:00" }] })).success).toBe(false);
    expect(planFormSchema.safeParse(valid({ rules: [{ ...base, startTime: "10:00", endTime: "18:00" }] })).success).toBe(true);
  });

  it("validates effect specific fields and unique rule names", () => {
    const earn = { ...emptyRule(), name: "earn", effectType: "earn_reward" as const, paidMinutes: "600" };
    expect(planFormSchema.safeParse(valid({ rules: [earn] })).success).toBe(false);
    const pct = { ...emptyRule(), name: "pct", effectType: "percentage_discount" as const, percent: "101" };
    expect(planFormSchema.safeParse(valid({ rules: [pct] })).success).toBe(false);
    const a = { ...emptyRule(), name: "Same", minutes: "60" };
    expect(planFormSchema.safeParse(valid({ rules: [a, { ...a, name: "same" }] })).success).toBe(false);
  });
});

describe("plan payload", () => {
  it("builds a compound rule payload that satisfies the API schema", () => {
    const rule = {
      ...emptyRule(),
      name: "Solo GTA6 on PS5",
      stationTypeIds: ["stype-1"],
      gameIds: ["g-3"],
      excludeAccessoryIds: ["acc-2"],
      players: "1",
      days: [6, 0],
      startTime: "10:00",
      endTime: "22:00",
      effectType: "earn_reward" as const,
      paidMinutes: "600",
      rewardMinutes: "60",
      expiryDays: "60",
      repeatable: false,
    };
    const form = valid({ exclusiveAccess: true, stackable: true, priority: "5", rules: [rule] });
    expect(planFormSchema.safeParse(form).success).toBe(true);
    const payload = toPlanPayload(form);
    expect(payload.priceMinor).toBe("99900");
    expect(payload.rules[0]).toMatchObject({
      predicate: { stationTypeIds: ["stype-1"], gameIds: ["g-3"], excludeAccessoryIds: ["acc-2"], players: 1 },
      schedule: { days: [0, 6], startTime: "10:00", endTime: "22:00" },
      effect: { type: "earn_reward", paidMinutes: 600, rewardMinutes: 60, accumulationDays: null, expiryDays: 60 },
      repeatable: false,
    });
    expect(membershipRuleSchema.safeParse(payload.rules[0]).success).toBe(true);
  });

  it("round trips an existing plan through the form", () => {
    const form = valid({ rules: [{ ...emptyRule(), name: "pct", effectType: "percentage_discount", percent: "15", players: "2" }] });
    const payload = toPlanPayload(form, ["rule-9"]);
    const back = planToForm({
      id: "p", version: 1, name: payload.name, status: "active", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
      price: { amountMinor: payload.priceMinor, currency: "INR" }, validityDays: payload.validityDays, includedMinutes: payload.includedMinutes,
      exclusiveAccess: false, stackable: false, priority: 0, ruleCount: 1, renewable: false, rules: payload.rules,
    });
    expect(back.rules[0]).toMatchObject({ name: "pct", effectType: "percentage_discount", percent: "15", players: "2" });
    expect(payload.rules[0].id).toBe("rule-9");
  });
});
