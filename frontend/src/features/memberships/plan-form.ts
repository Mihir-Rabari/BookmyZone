import { z } from "zod";
import { membershipRuleSchema, type MembershipPlan, type MembershipRule, type RuleEffectType } from "@/lib/api/schemas";

/** Form values are strings so the inputs stay controllable; they are validated, then converted. */
export interface RuleFormValues {
  name: string;
  stationTypeIds: string[];
  stationIds: string[];
  gameIds: string[];
  accessoryIds: string[];
  excludeStationIds: string[];
  excludeGameIds: string[];
  excludeAccessoryIds: string[];
  /** "" means any player count. */
  players: string;
  days: number[];
  startTime: string;
  endTime: string;
  effectType: RuleEffectType;
  minutes: string;
  amount: string;
  percent: string;
  hourlyRate: string;
  paidMinutes: string;
  rewardMinutes: string;
  accumulationDays: string;
  expiryDays: string;
  repeatable: boolean;
}

export interface PlanFormValues {
  name: string;
  price: string;
  validityDays: string;
  includedMinutes: string;
  exclusiveAccess: boolean;
  stackable: boolean;
  priority: string;
  renewable: boolean;
  rules: RuleFormValues[];
}

export const MAX_RULES = 20;

export const EFFECT_LABELS: Record<RuleEffectType, string> = {
  included_minutes: "Included hours",
  fixed_discount: "Fixed discount",
  percentage_discount: "Percentage discount",
  special_tariff: "Special tariff (per hour)",
  earn_reward: "Paid N earns M reward hours",
};

export const DAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export function emptyRule(): RuleFormValues {
  return {
    name: "", stationTypeIds: [], stationIds: [], gameIds: [], accessoryIds: [],
    excludeStationIds: [], excludeGameIds: [], excludeAccessoryIds: [],
    players: "", days: [], startTime: "", endTime: "",
    effectType: "included_minutes", minutes: "", amount: "", percent: "", hourlyRate: "",
    paidMinutes: "", rewardMinutes: "", accumulationDays: "", expiryDays: "", repeatable: true,
  };
}

export function emptyPlan(): PlanFormValues {
  return {
    name: "", price: "", validityDays: "30", includedMinutes: "0", exclusiveAccess: false, stackable: false,
    priority: "0", renewable: false, rules: [],
  };
}

// ---------- money and number helpers ----------
/** "999.50" -> "99950". Returns null when not a valid non-negative amount with at most 2 decimals. */
export function rupeesToMinor(input: string): string | null {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!m) return null;
  return String(BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0"));
}
export function minorToRupees(minor: string): string {
  const n = BigInt(minor);
  const frac = n % 100n;
  return frac === 0n ? String(n / 100n) : `${n / 100n}.${String(frac).padStart(2, "0")}`;
}

const wholeNumber = (v: string, min: number, max: number) => /^\d+$/.test(v.trim()) && Number(v) >= min && Number(v) <= max;
const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;

// ---------- validation ----------
const ruleFormSchema = z
  .object({
    name: z.string().trim().min(1, "Name the rule").max(80, "Use at most 80 characters"),
    stationTypeIds: z.array(z.string()),
    stationIds: z.array(z.string()),
    gameIds: z.array(z.string()),
    accessoryIds: z.array(z.string()),
    excludeStationIds: z.array(z.string()),
    excludeGameIds: z.array(z.string()),
    excludeAccessoryIds: z.array(z.string()),
    players: z.string(),
    days: z.array(z.number().int().min(0).max(6)),
    startTime: z.string(),
    endTime: z.string(),
    effectType: z.enum(["included_minutes", "fixed_discount", "percentage_discount", "special_tariff", "earn_reward"]),
    minutes: z.string(),
    amount: z.string(),
    percent: z.string(),
    hourlyRate: z.string(),
    paidMinutes: z.string(),
    rewardMinutes: z.string(),
    accumulationDays: z.string(),
    expiryDays: z.string(),
    repeatable: z.boolean(),
  })
  .superRefine((r, ctx) => {
    const bad = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (r.players.trim() !== "" && !wholeNumber(r.players, 1, 50)) bad("players", "Enter a whole number from 1 to 50, or leave empty for any");
    const overlap = (inc: string[], exc: string[], path: string, what: string) => {
      if (inc.some((x) => exc.includes(x))) bad(path, `The same ${what} cannot be both included and excluded`);
    };
    overlap(r.stationIds, r.excludeStationIds, "excludeStationIds", "station");
    overlap(r.gameIds, r.excludeGameIds, "excludeGameIds", "game");
    overlap(r.accessoryIds, r.excludeAccessoryIds, "excludeAccessoryIds", "accessory");
    const hasStart = r.startTime.trim() !== "";
    const hasEnd = r.endTime.trim() !== "";
    if (hasStart !== hasEnd) bad(hasStart ? "endTime" : "startTime", "Set both start and end time, or neither");
    if (hasStart && !hhmm.test(r.startTime)) bad("startTime", "Use 24-hour HH:MM");
    if (hasEnd && !hhmm.test(r.endTime)) bad("endTime", "Use 24-hour HH:MM");
    if (hasStart && hasEnd && hhmm.test(r.startTime) && hhmm.test(r.endTime) && r.startTime >= r.endTime)
      bad("endTime", "End time must be after start time (split overnight windows into two rules)");
    switch (r.effectType) {
      case "included_minutes":
        if (!wholeNumber(r.minutes, 1, 100_000)) bad("minutes", "Enter included minutes, 1 or more");
        break;
      case "fixed_discount": {
        const m = rupeesToMinor(r.amount);
        if (m === null || m === "0") bad("amount", "Enter an amount above 0 with at most 2 decimals");
        break;
      }
      case "percentage_discount":
        if (!wholeNumber(r.percent, 1, 100)) bad("percent", "Enter a whole percentage from 1 to 100");
        break;
      case "special_tariff":
        if (rupeesToMinor(r.hourlyRate) === null) bad("hourlyRate", "Enter an hourly rate with at most 2 decimals");
        break;
      case "earn_reward":
        if (!wholeNumber(r.paidMinutes, 1, 100_000)) bad("paidMinutes", "Enter paid minutes (N), 1 or more");
        if (!wholeNumber(r.rewardMinutes, 1, 100_000)) bad("rewardMinutes", "Enter reward minutes (M), 1 or more");
        if (r.accumulationDays.trim() !== "" && !wholeNumber(r.accumulationDays, 1, 3650)) bad("accumulationDays", "Use 1 to 3650 days, or leave empty");
        if (r.expiryDays.trim() !== "" && !wholeNumber(r.expiryDays, 1, 3650)) bad("expiryDays", "Use 1 to 3650 days, or leave empty");
        break;
    }
  });

export const planFormSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a plan name").max(80, "Use at most 80 characters"),
    price: z.string().refine((v) => rupeesToMinor(v) !== null, "Enter a price such as 999 or 999.50"),
    validityDays: z.string().refine((v) => wholeNumber(v, 1, 3650), "Validity is 1 to 3650 days. Plans always expire"),
    includedMinutes: z.string().refine((v) => wholeNumber(v, 0, 1_000_000), "Enter included minutes, 0 or more"),
    exclusiveAccess: z.boolean(),
    stackable: z.boolean(),
    priority: z.string().refine((v) => wholeNumber(v, 0, 1000), "Priority is a whole number from 0 to 1000"),
    renewable: z.boolean(),
    rules: z.array(ruleFormSchema).max(MAX_RULES, `A plan can have at most ${MAX_RULES} rules`),
  })
  .superRefine((p, ctx) => {
    const names = new Set<string>();
    p.rules.forEach((r, i) => {
      const k = r.name.trim().toLowerCase();
      if (k && names.has(k)) ctx.addIssue({ code: "custom", path: ["rules", i, "name"], message: "Rule names must be unique within a plan" });
      names.add(k);
    });
  });

// ---------- API payload ----------
export interface PlanPayload {
  name: string;
  priceMinor: string;
  validityDays: number;
  includedMinutes: number;
  exclusiveAccess: boolean;
  stackable: boolean;
  priority: number;
  renewable: boolean;
  rules: MembershipRule[];
}

const optInt = (v: string): number | null => (v.trim() === "" ? null : Number(v));

export function ruleToPayload(r: RuleFormValues, id?: string): MembershipRule {
  let effect: MembershipRule["effect"];
  switch (r.effectType) {
    case "included_minutes": effect = { type: "included_minutes", minutes: Number(r.minutes) }; break;
    case "fixed_discount": effect = { type: "fixed_discount", amountMinor: rupeesToMinor(r.amount) ?? "0" }; break;
    case "percentage_discount": effect = { type: "percentage_discount", percent: Number(r.percent) }; break;
    case "special_tariff": effect = { type: "special_tariff", hourlyRateMinor: rupeesToMinor(r.hourlyRate) ?? "0" }; break;
    case "earn_reward":
      effect = { type: "earn_reward", paidMinutes: Number(r.paidMinutes), rewardMinutes: Number(r.rewardMinutes), accumulationDays: optInt(r.accumulationDays), expiryDays: optInt(r.expiryDays) };
      break;
  }
  return {
    ...(id ? { id } : {}),
    name: r.name.trim(),
    predicate: {
      stationTypeIds: r.stationTypeIds, stationIds: r.stationIds, gameIds: r.gameIds, accessoryIds: r.accessoryIds,
      excludeStationIds: r.excludeStationIds, excludeGameIds: r.excludeGameIds, excludeAccessoryIds: r.excludeAccessoryIds,
      players: optInt(r.players),
    },
    schedule: { days: [...r.days].sort(), startTime: r.startTime.trim() || null, endTime: r.endTime.trim() || null },
    effect,
    repeatable: r.repeatable,
  };
}

/** Converts validated form values to the API payload and validates the rules against the API schema. */
export function toPlanPayload(v: PlanFormValues, ruleIds: (string | undefined)[] = []): PlanPayload {
  const rules = v.rules.map((r, i) => membershipRuleSchema.parse(ruleToPayload(r, ruleIds[i])));
  return {
    name: v.name.trim(),
    priceMinor: rupeesToMinor(v.price) ?? "0",
    validityDays: Number(v.validityDays),
    includedMinutes: Number(v.includedMinutes),
    exclusiveAccess: v.exclusiveAccess,
    stackable: v.stackable,
    priority: Number(v.priority),
    renewable: v.renewable,
    rules,
  };
}

export function planToForm(p: MembershipPlan): PlanFormValues {
  return {
    name: p.name,
    price: minorToRupees(p.price.amountMinor),
    validityDays: p.validityDays === null ? "" : String(p.validityDays),
    includedMinutes: String(p.includedMinutes ?? 0),
    exclusiveAccess: p.exclusiveAccess,
    stackable: p.stackable,
    priority: String(p.priority),
    renewable: p.renewable,
    rules: p.rules.map((r) => {
      const e = r.effect;
      return {
        ...emptyRule(),
        name: r.name,
        ...r.predicate,
        players: r.predicate.players === null ? "" : String(r.predicate.players),
        days: r.schedule.days,
        startTime: r.schedule.startTime ?? "",
        endTime: r.schedule.endTime ?? "",
        effectType: e.type,
        minutes: e.type === "included_minutes" ? String(e.minutes) : "",
        amount: e.type === "fixed_discount" ? minorToRupees(e.amountMinor) : "",
        percent: e.type === "percentage_discount" ? String(e.percent) : "",
        hourlyRate: e.type === "special_tariff" ? minorToRupees(e.hourlyRateMinor) : "",
        paidMinutes: e.type === "earn_reward" ? String(e.paidMinutes) : "",
        rewardMinutes: e.type === "earn_reward" ? String(e.rewardMinutes) : "",
        accumulationDays: e.type === "earn_reward" && e.accumulationDays !== null ? String(e.accumulationDays) : "",
        expiryDays: e.type === "earn_reward" && e.expiryDays !== null ? String(e.expiryDays) : "",
        repeatable: r.repeatable,
      };
    }),
  };
}

/** One-line human summary of a rule, for lists and the review step. */
export function describeRule(r: MembershipRule): string {
  const e = r.effect;
  switch (e.type) {
    case "included_minutes": return `${e.minutes} included minutes`;
    case "fixed_discount": return `Fixed discount of ${minorToRupees(e.amountMinor)}`;
    case "percentage_discount": return `${e.percent}% discount`;
    case "special_tariff": return `Special tariff ${minorToRupees(e.hourlyRateMinor)} per hour`;
    case "earn_reward": return `Pay ${e.paidMinutes} min, earn ${e.rewardMinutes} min`;
  }
}
