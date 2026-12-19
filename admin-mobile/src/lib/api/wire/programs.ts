/**
 * Mappers for membership plans and loyalty programs. The UI rule model (compound predicate, schedule,
 * five effects) is translated to the backend rule AST (`ruleKind`, predicate tree, effect) and back.
 * Rules the UI cannot express (access rules, other predicate shapes) are kept as `extraRules` and sent
 * back unchanged, so editing a plan in the UI never drops them. Rule names are not stored by the
 * backend (BLOCKERS B-006): they read back as "Rule N".
 */
import { isObj, str, type Json } from "./bookings";

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown, fallback = 0) => (typeof v === "number" ? v : fallback);

// ---------- predicate ----------
const FIELD_LISTS: [string, string, boolean][] = [
  ["stationTypeIds", "stationTypeId", false],
  ["stationIds", "stationId", false],
  ["gameIds", "gameId", false],
  ["accessoryIds", "accessoryId", false],
  ["excludeStationIds", "stationId", true],
  ["excludeGameIds", "gameId", true],
  ["excludeAccessoryIds", "accessoryId", true],
];

export function predicateToWire(p: Json, schedule: Json): Json {
  const all: Json[] = [];
  for (const [ui, field, negate] of FIELD_LISTS) {
    const ids = arr(p[ui]);
    if (!ids.length) continue;
    const node = { in: { field, values: ids } };
    all.push(negate ? { not: node } : node);
  }
  if (typeof p.players === "number") all.push({ eq: { field: "players", value: p.players } });
  const days = arr(schedule.days);
  const from = schedule.startTime, to = schedule.endTime;
  if (days.length || from || to) all.push({ window: { ...(days.length ? { weekdays: days } : {}), from: from ?? "00:00", to: to ?? "23:59" } });
  return { all };
}

/** Predicate tree back to the UI parts, or null when the tree has a shape the UI cannot show. */
export function predicateToUi(raw: unknown): { predicate: Json; schedule: Json } | null {
  if (!isObj(raw) || !Array.isArray(raw.all)) return null;
  const predicate: Json = { stationTypeIds: [], stationIds: [], gameIds: [], accessoryIds: [], excludeStationIds: [], excludeGameIds: [], excludeAccessoryIds: [], players: null };
  const schedule: Json = { days: [], startTime: null, endTime: null };
  for (const n of raw.all) {
    if (!isObj(n)) return null;
    const neg = isObj(n.not) ? n.not : null;
    const leaf = neg ?? n;
    if (isObj(leaf.in)) {
      const f = leaf.in as Json;
      const entry = FIELD_LISTS.find(([, field, ex]) => field === f.field && ex === Boolean(neg));
      if (!entry) return null;
      predicate[entry[0]] = arr(f.values);
    } else if (!neg && isObj(n.eq) && (n.eq as Json).field === "players") predicate.players = (n.eq as Json).value;
    else if (!neg && isObj(n.window)) {
      const w = n.window as Json;
      schedule.days = arr(w.weekdays);
      schedule.startTime = str(w.from) === "00:00" && str(w.to) === "23:59" ? null : str(w.from);
      schedule.endTime = str(w.from) === "00:00" && str(w.to) === "23:59" ? null : str(w.to);
    } else return null;
  }
  return { predicate, schedule };
}

// ---------- effects ----------
export function ruleToWire(rule: Json): Json | { problem: string; field?: string } {
  const w = ruleBodyToWire(rule);
  // Rule names are published since Round 3 (1 to 120 characters, ADR-016).
  const name = str(rule.name).trim();
  return "problem" in w || !name ? w : { ...w, name: name.slice(0, 120) };
}

function ruleBodyToWire(rule: Json): Json | { problem: string; field?: string } {
  const e = isObj(rule.effect) ? rule.effect : {};
  const predicate = predicateToWire(isObj(rule.predicate) ? rule.predicate : {}, isObj(rule.schedule) ? rule.schedule : {});
  switch (e.type) {
    case "included_minutes":
      return { ruleKind: "included", predicate, effect: { minutes: e.minutes } };
    case "fixed_discount":
      return { ruleKind: "discount", predicate, effect: { type: "fixed", amountMinor: e.amountMinor } };
    case "percentage_discount":
      return { ruleKind: "discount", predicate, effect: { type: "percent", basisPoints: num(e.percent) * 100 } };
    case "special_tariff":
      return { ruleKind: "special_tariff", predicate, effect: { amountMinor: e.hourlyRateMinor } };
    case "earn_reward":
      if (e.accumulationDays === null) return { problem: "The backend needs an accumulation window for earn rules", field: "accumulationDays" };
      if (e.expiryDays === null) return { problem: "The backend needs a reward expiry for earn rules", field: "expiryDays" };
      return { ruleKind: "earn", predicate, effect: { thresholdMinutes: e.paidMinutes, rewardMinutes: e.rewardMinutes, periodDays: e.accumulationDays, expiryDays: e.expiryDays, repeatable: rule.repeatable === true } };
    default:
      return { problem: "Unknown effect" };
  }
}

export function ruleToUi(w: Json, index: number): Json | null {
  const parts = predicateToUi(w.predicate);
  const e = isObj(w.effect) ? w.effect : {};
  if (!parts || w.enabled === false) return null;
  let effect: Json | null = null;
  let repeatable = false;
  if (w.ruleKind === "included" && typeof e.minutes === "number" && Object.keys(e).every((k) => k === "minutes")) effect = { type: "included_minutes", minutes: e.minutes };
  else if (w.ruleKind === "discount" && e.type === "fixed") effect = { type: "fixed_discount", amountMinor: e.amountMinor };
  else if (w.ruleKind === "discount" && e.type === "percent" && num(e.basisPoints) % 100 === 0) effect = { type: "percentage_discount", percent: num(e.basisPoints) / 100 };
  else if (w.ruleKind === "special_tariff") effect = { type: "special_tariff", hourlyRateMinor: e.amountMinor };
  else if (w.ruleKind === "earn") {
    effect = { type: "earn_reward", paidMinutes: e.thresholdMinutes, rewardMinutes: e.rewardMinutes, accumulationDays: e.periodDays, expiryDays: e.expiryDays };
    repeatable = e.repeatable === true;
  }
  if (!effect) return null;
  return { id: w.id, name: typeof w.name === "string" && w.name.trim() ? w.name : `Rule ${index + 1}`, predicate: parts.predicate, schedule: parts.schedule, effect, repeatable };
}

const isExclusiveGrant = (r: Json) => r.ruleKind === "access" && isObj(r.effect) && r.effect.type === "grant" && r.effect.exclusive === true;

/** Split wire rules into editable UI rules and the rest. */
export function rulesToUi(rules: unknown): { rules: Json[]; extraRules: Json[]; exclusiveAccess: boolean; includedMinutes: number } {
  const ui: Json[] = [];
  const extra: Json[] = [];
  let included = 0;
  arr(rules).filter(isObj).forEach((r) => {
    const u = ruleToUi(r, ui.length);
    if (u) {
      ui.push(u);
      const e = u.effect as Json;
      if (e.type === "included_minutes") included += num(e.minutes);
    } else extra.push(r);
  });
  return { rules: ui, extraRules: extra, exclusiveAccess: extra.some(isExclusiveGrant), includedMinutes: included };
}

// ---------- plans ----------
export function planToUi(w: Json, currency: string, archived: boolean): Json {
  const r = rulesToUi(w.rules);
  return {
    id: w.id,
    version: w.version,
    name: w.name,
    status: archived ? "archived" : "active",
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
    price: { amountMinor: str(w.priceMinor, "0"), currency },
    validityDays: typeof w.validityDays === "number" ? w.validityDays : null,
    ...(r.includedMinutes > 0 ? { includedMinutes: r.includedMinutes } : {}),
    isDefault: w.isDefault === true,
    exclusiveAccess: r.exclusiveAccess,
    stackable: w.stackable === true,
    priority: num(w.priority),
    ruleCount: arr(w.rules).length,
    // ADR-016: published plan flag, default true. A non-renewable plan cannot be renewed or given autopay consent.
    renewable: w.renewable !== false,
    rules: r.rules,
    extraRules: r.extraRules,
  };
}

/** UI plan input to the plan body. Returns the problems the backend would reject (unsupported earn rules). */
export function planToWire(input: Json): { body: Json; problems: { path: string; message: string }[] } {
  const body: Json = {};
  const problems: { path: string; message: string }[] = [];
  for (const [ui, wire] of [["name", "name"], ["priceMinor", "priceMinor"], ["validityDays", "validityDays"], ["stackable", "stackable"], ["priority", "priority"], ["renewable", "renewable"]] as const) {
    if (input[ui] !== undefined) body[wire] = input[ui];
  }
  if (typeof input.expectedVersion === "number") body.expectedVersion = input.expectedVersion;
  if (Array.isArray(input.rules)) {
    const wire: Json[] = [];
    (input.rules as Json[]).forEach((r, i) => {
      const w = ruleToWire(r);
      if ("problem" in w) problems.push({ path: `rules.${i}.${str(w.field, "effect")}`, message: str(w.problem) });
      else wire.push(w);
    });
    const hasIncludedRule = (input.rules as Json[]).some((r) => isObj(r.effect) && r.effect.type === "included_minutes");
    if (num(input.includedMinutes) > 0 && !hasIncludedRule) wire.push({ ruleKind: "included", predicate: { all: [] }, effect: { minutes: input.includedMinutes } });
    // The backend rejects unknown rule keys (the `id` it returns on reads), so kept rules are reduced to the writable ones.
    const writable = (r: Json): Json => Object.fromEntries(Object.entries(r).filter(([k]) => ["ruleKind", "priority", "predicate", "effect", "enabled", "name"].includes(k) && !(k === "name" && (r.name === null || r.name === ""))));
    const extra = arr(input.extraRules).filter(isObj).filter((r) => !isExclusiveGrant(r) || input.exclusiveAccess === true).map(writable);
    wire.push(...extra);
    if (input.exclusiveAccess === true && !extra.some(isExclusiveGrant)) wire.push({ ruleKind: "access", predicate: { all: [] }, effect: { type: "grant", exclusive: true } });
    body.rules = wire;
  }
  return { body, problems };
}

// ---------- loyalty programs ----------
const coverageIds = (c: unknown, key: string): string[] => (isObj(c) && Array.isArray(c[key]) ? (c[key] as string[]) : []);

export function loyaltyToUi(w: Json, archived: boolean): Json {
  return {
    id: w.id,
    version: w.version,
    name: str(w.name),
    status: archived ? "archived" : "active",
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
    periodDays: num(w.periodDays),
    expiryDays: num(w.expiryDays),
    paidMinutesThreshold: num(w.thresholdMinutes),
    rewardMinutes: num(w.rewardMinutes),
    rewardGameIds: coverageIds(w.coverage, "games"),
    rewardAccessoryIds: coverageIds(w.coverage, "accessories"),
  };
}

/** UI program input to the body. `current` is the existing coverage, so station coverage is kept on update. */
export function loyaltyToWire(input: Json, current?: Json): Json {
  const body: Json = {};
  for (const [ui, wire] of [["name", "name"], ["periodDays", "periodDays"], ["expiryDays", "expiryDays"], ["paidMinutesThreshold", "thresholdMinutes"], ["rewardMinutes", "rewardMinutes"]] as const) {
    if (input[ui] !== undefined) body[wire] = input[ui];
  }
  if (typeof input.expectedVersion === "number") body.expectedVersion = input.expectedVersion;
  if (input.rewardGameIds !== undefined || input.rewardAccessoryIds !== undefined) {
    const cov: Json = { ...(current ?? {}) };
    delete cov.games;
    delete cov.accessories;
    const games = arr(input.rewardGameIds), acc = arr(input.rewardAccessoryIds);
    if (games.length) cov.games = games;
    if (acc.length) cov.accessories = acc;
    body.coverage = cov;
  }
  return body;
}

// ---------- plan preview ----------
const REASON: Record<string, string> = { denied: "an explicit deny rule applies", membership_required: "another plan is required for this booking", interval_not_covered: "the membership does not cover the whole interval" };

/** `POST /membership-plans/{id}/preview` to the UI preview. Amounts are formatted in the venue currency. */
export function planPreviewToUi(w: Json, format: (m: Json) => string): Json {
  const access = isObj(w.access) ? w.access : {};
  const eligible = access.allowed === true;
  const trace = (k: string) => arr(w[k]).filter(isObj);
  const total = isObj(w.total) ? format(w.total) : "";
  const original = isObj(w.originalTotal) ? format(w.originalTotal) : "";
  const inc = isObj(w.included) ? num(w.included.coveredMinutes) : 0;
  const explanation = eligible
    ? `The booking would cost ${total} instead of ${original}${inc ? `, with ${inc} included minutes` : ""}. ${w.assumes ? `This assumes ${str(w.assumes)}.` : ""}`.trim()
    : `This plan would not apply: ${REASON[str(access.reason)] ?? str(access.reason, "not eligible")}.`;
  return {
    eligible,
    explanation,
    appliedRuleIds: trace("appliedRules").map((t) => t.ruleId).filter((x): x is string => typeof x === "string"),
    rejectedRules: trace("rejectedRules").filter((t) => typeof t.ruleId === "string").map((t) => ({ ruleId: t.ruleId, reason: str(t.reason) })),
  };
}
