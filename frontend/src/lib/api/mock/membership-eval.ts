/**
 * DEV/TEST mock of the membership rule engine preview and input validation.
 * The real evaluation is server side (membership-rule-engine.md); this mirrors only
 * the predicate matching needed to exercise the UI. Never imported by production code.
 */
import type * as S from "../schemas";
import { membershipRuleSchema } from "../schemas";
import { z } from "zod";

export interface PreviewContext {
  stationTypeId?: string;
  stationId?: string;
  players?: number;
  gameId?: string;
  accessoryId?: string;
  startAt?: string;
}

const VENUE_TZ = "Asia/Kolkata";

function localDayAndMinutes(iso: string): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: VENUE_TZ, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { day, minutes: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}
const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Why the rule does not match, or null when it matches. */
export function rejectionReason(rule: S.MembershipRule, ctx: PreviewContext, name: (id: string) => string): string | null {
  const p = rule.predicate;
  if (p.stationTypeIds.length && (!ctx.stationTypeId || !p.stationTypeIds.includes(ctx.stationTypeId)))
    return `Station type ${ctx.stationTypeId ? name(ctx.stationTypeId) : "(none)"} is not covered`;
  if (p.stationIds.length && (!ctx.stationId || !p.stationIds.includes(ctx.stationId))) return "This station is not covered";
  if (ctx.stationId && p.excludeStationIds.includes(ctx.stationId)) return "This station is excluded";
  if (p.gameIds.length && (!ctx.gameId || !p.gameIds.includes(ctx.gameId))) return "This game is not covered";
  if (ctx.gameId && p.excludeGameIds.includes(ctx.gameId)) return "This game is excluded";
  if (p.accessoryIds.length && (!ctx.accessoryId || !p.accessoryIds.includes(ctx.accessoryId))) return "This accessory is not covered";
  if (ctx.accessoryId && p.excludeAccessoryIds.includes(ctx.accessoryId)) return "This accessory is excluded";
  if (p.players !== null && ctx.players !== p.players) return `Only for exactly ${p.players} player${p.players === 1 ? "" : "s"}`;
  if (ctx.startAt && (rule.schedule.days.length || rule.schedule.startTime)) {
    const { day, minutes } = localDayAndMinutes(ctx.startAt);
    if (rule.schedule.days.length && !rule.schedule.days.includes(day)) return "Not valid on this day of the week";
    if (rule.schedule.startTime && rule.schedule.endTime && (minutes < toMinutes(rule.schedule.startTime) || minutes >= toMinutes(rule.schedule.endTime)))
      return `Only valid between ${rule.schedule.startTime} and ${rule.schedule.endTime}`;
  }
  return null;
}

export function previewPlan(plan: S.MembershipPlan, ctx: PreviewContext, name: (id: string) => string) {
  const applied: string[] = [];
  const rejected: { ruleId: string; reason: string }[] = [];
  plan.rules.forEach((rule, i) => {
    const ruleId = rule.id ?? `rule-${i + 1}`;
    const reason = rejectionReason(rule, ctx, name);
    if (reason) rejected.push({ ruleId, reason });
    else applied.push(ruleId);
  });
  const eligible = applied.length > 0;
  return {
    eligible,
    explanation: eligible
      ? `${applied.length} rule${applied.length === 1 ? "" : "s"} apply to this booking.`
      : plan.rules.length === 0
        ? "This plan has no rules, so it grants no benefits."
        : "No rule in this plan applies to this booking.",
    appliedRuleIds: applied,
    rejectedRules: rejected,
  };
}

const rulesInput = z.array(membershipRuleSchema).max(20);

/** Validates the builder payload the way the server would. Returns field errors or null. */
export function validatePlanInput(body: Record<string, unknown>): Record<string, string[]> | null {
  const errors: Record<string, string[]> = {};
  const add = (k: string, m: string) => (errors[k] ??= []).push(m);
  if ("rules" in body) {
    const parsed = rulesInput.safeParse(body.rules);
    if (!parsed.success) for (const i of parsed.error.issues) add(`rules.${i.path.join(".")}`, i.message);
  }
  for (const k of ["validityDays", "includedMinutes", "priority"] as const) {
    if (k in body && (typeof body[k] !== "number" || !Number.isInteger(body[k]) || (body[k] as number) < 0)) add(k, "Must be a whole number, zero or more");
  }
  if ("validityDays" in body && Number(body.validityDays) < 1) add("validityDays", "Validity must be at least 1 day (plans never last forever)");
  return Object.keys(errors).length ? errors : null;
}
