/**
 * Config mapper of the wire adapter: UI `ConfigDoc {kind, version, values}` <-> the published
 * `pricing`, `policies` and `schedule` endpoints (payload shapes: bmz-backend config/policy-schemas.ts).
 *
 * Rules:
 * - Nothing is invented. UI values the contract cannot express are listed in `ConfigDoc.unsupported`
 *   (screens hide them) and, when an edit would need them, publishing is rejected with a field error.
 * - Backend values the UI has no field for are kept in `values` under extra keys and sent back
 *   unchanged on publish, so a publish never drops them.
 * See BLOCKERS.md B-004 for every gap.
 */
import { RESOLUTIONS } from "@/features/config-kit/resolutions";
import { ApiError } from "../errors";

export type Json = Record<string, unknown>;
export type ConfigArea = "pricing" | "policies" | "schedule";
export const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObj) : []);

export interface UiConfigDoc {
  kind: ConfigArea;
  version: number;
  publishedAt: string | null;
  values: Json;
  unsupported?: string[];
}
export interface ConfigProblem {
  path: string;
  message: string;
}

const unsupportedError = (message: string) => new ApiError({ status: 422, code: "CONFIG_UNSUPPORTED", message });

// ------------------------------------------------------------------ pricing

export const POLICY_KINDS = ["booking_rules", "showup", "hold", "shift", "cancellation"] as const;
export type PolicyKind = (typeof POLICY_KINDS)[number];

interface WireLine {
  targetKind: string;
  targetId: string;
  playerCount: number | null;
  durationMinutes: number;
  amountMinor: string;
  mode: string;
}

/** The hourly rate of the UI is the price of the 60 minute line; the contract has no prorated rate. */
const HOUR = 60;
/** Lines of one station, accessory or game: edited in the per-station grid and the accessory and game price cards. */
const isTargetLine = (l: WireLine) => (l.targetKind === "station" && l.mode === "base") || (["accessory", "game"].includes(l.targetKind) && (l.mode === "addon" || l.mode === "own"));
const isEditable = (l: WireLine, types: Set<string>) => l.targetKind === "station_type" && l.mode === "base" && types.has(l.targetId);

/**
 * Tariff lines of the contract: one total price per (target, mode, player count, duration). A line with a player count
 * overrides the line without one for that party size (backend pricing/engine.ts). The UI shows these as "player prices".
 */
export function pricingToUi(raw: unknown, currency: string, activeTypeIds: Set<string>, typeMax?: Map<string, number>): { values: Json; unsupported: string[] } {
  const lines = arr(isObj(raw) ? raw.currentLines : undefined) as unknown as WireLine[];
  const editable = lines.filter((l) => isEditable(l, activeTypeIds));
  const perType = new Map<string, Map<string, string>>();
  for (const l of editable) {
    const m = perType.get(l.targetId) ?? new Map<string, string>();
    m.set(`${l.playerCount ?? 0}|${l.durationMinutes}`, String(l.amountMinor));
    perType.set(l.targetId, m);
  }
  const signature = (m: Map<string, string>) => JSON.stringify([...m].sort((a, b) => a[0].localeCompare(b[0])));
  // The shared tariff is what the type that seats the most carries. A type that seats fewer carries the same lines minus the
  // party sizes it cannot seat (the backend refuses those), so compare each type with the shared tariff cut to its own size.
  const seats = (id: string) => typeMax?.get(id) ?? Infinity;
  const cut = (m: Map<string, string>, max: number) => new Map([...m].filter(([k]) => Number(k.split("|")[0]) <= max));
  const reference = [...perType].sort((a, b) => seats(b[0]) - seats(a[0]))[0];
  // A station type with no lines yet (just created) is not a difference: it takes the shared tariff on the next publish.
  if (reference && [...perType].some(([id, m]) => signature(m) !== signature(cut(reference[1], seats(id))))) {
    throw unsupportedError("Prices differ between station types. This screen sets one tariff for every station type, so it cannot show or edit them without losing data.");
  }
  const shared = [...(reference?.[1] ?? new Map<string, string>())].map(([k, amount]) => {
    const [players, minutes] = k.split("|").map(Number);
    return { players, minutes, priceMinor: Number(amount) };
  });
  const values: Json = {
    currency,
    durationTariffs: shared.filter((t) => t.players === 0 && t.minutes !== HOUR).sort((a, b) => a.minutes - b.minutes).map(({ minutes, priceMinor }) => ({ minutes, priceMinor })),
    playerPrices: shared.filter((t) => t.players > 0).sort((a, b) => a.players - b.players || a.minutes - b.minutes),
    targetLines: lines.filter(isTargetLine).map((l) => ({ targetKind: l.targetKind, targetId: l.targetId, mode: l.mode, players: l.playerCount ?? 0, minutes: l.durationMinutes, priceMinor: Number(l.amountMinor) })),
    preservedLines: lines.filter((l) => !isEditable(l, activeTypeIds) && !isTargetLine(l)),
  };
  const rate = shared.find((t) => t.players === 0 && t.minutes === HOUR);
  if (rate) values.ratePerHourMinor = rate.priceMinor;
  return { values, unsupported: [] };
}

export function pricingToWire(values: Json, currency: string, activeTypeIds: string[], typeMax?: Map<string, number>): { payload?: Json; problems: ConfigProblem[] } {
  const problems: ConfigProblem[] = [];
  if (typeof values.currency === "string" && values.currency !== currency) problems.push({ path: "currency", message: `The currency is set on the venue (${currency}) and cannot be changed here` });
  if (activeTypeIds.length === 0) problems.push({ path: "lines", message: "Create a station type before setting prices" });
  if (problems.length) return { problems };
  const prices: [number | null, number, number][] = [];
  if (typeof values.ratePerHourMinor === "number") prices.push([null, HOUR, values.ratePerHourMinor]);
  for (const t of arr(values.durationTariffs)) prices.push([null, Number(t.minutes), Number(t.priceMinor)]);
  for (const t of arr(values.playerPrices)) prices.push([Number(t.players), Number(t.minutes), Number(t.priceMinor)]);
  const lines = [
    ...activeTypeIds.flatMap((targetId) =>
      // A type is only priced for party sizes its stations can seat: the backend refuses a price above that.
      prices
        .filter(([playerCount]) => playerCount === null || playerCount <= (typeMax?.get(targetId) ?? Infinity))
        .map(([playerCount, durationMinutes, amount]) => ({ targetKind: "station_type", targetId, playerCount, durationMinutes, amountMinor: String(amount), mode: "base" })),
    ),
    ...arr(values.targetLines).map((t) => ({ targetKind: t.targetKind, targetId: t.targetId, playerCount: Number(t.players) > 0 ? Number(t.players) : null, durationMinutes: Number(t.minutes), amountMinor: String(t.priceMinor), mode: t.mode })),
    ...arr(values.preservedLines),
  ];
  return { payload: { lines }, problems };
}

// ------------------------------------------------------------------ policies (settings)

const KIND_LABEL_TO_FIELDS: Record<string, string> = {
  graceMinutes: "showUpGraceMinutes",
  holdMinutes: "holdMinutes",
  slotIntervalMinutes: "gridMinutes",
  horizonDays: "bookingHorizonDays",
  leadTimeMinutes: "bookingLeadTimeMinutes",
  searchHorizonHours: "shiftSearchHorizonHours",
  maxSuccessfulShifts: "shiftAllowance",
  allowedDurationsMinutes: "allowedDurationsMinutes",
  minDurationMinutes: "minDurationMinutes",
  maxDurationMinutes: "maxDurationMinutes",
  freeUntilMinutesBefore: "cancellationDeadlineMinutes",
  fixedMinor: "cancellationFeeFixedMinor",
  percent: "cancellationFeePercent",
  mode: "cancellationFeeMode",
};

/** `kind` of a published payload, or undefined when not a policy payload. */
const kindOf = (p: unknown): PolicyKind | undefined => (isObj(p) && (POLICY_KINDS as readonly string[]).includes(String(p.kind)) ? (p.kind as PolicyKind) : undefined);

/** Policy payloads per kind to UI values. Kinds that are absent contribute no keys. */
export function policiesToUi(byKind: Partial<Record<PolicyKind, Json>>): { values: Json; unsupported: string[] } {
  const v: Json = {};
  const rules = byKind.booking_rules;
  if (rules) {
    v.gridMinutes = rules.slotIntervalMinutes;
    v.bookingHorizonDays = rules.horizonDays;
    v.bookingLeadTimeMinutes = rules.leadTimeMinutes;
    if (Array.isArray(rules.allowedDurationsMinutes)) v.allowedDurationsMinutes = rules.allowedDurationsMinutes;
    if (typeof rules.minDurationMinutes === "number") v.minDurationMinutes = rules.minDurationMinutes;
    if (typeof rules.maxDurationMinutes === "number") v.maxDurationMinutes = rules.maxDurationMinutes;
    if (typeof rules.maxAccessoriesPerBooking === "number") v.maxAccessoriesPerBooking = rules.maxAccessoriesPerBooking;
    if (typeof rules.requireGame === "boolean") v.requireGame = rules.requireGame;
  }
  if (byKind.showup) v.showUpGraceMinutes = byKind.showup.graceMinutes;
  if (byKind.hold) v.holdMinutes = byKind.hold.holdMinutes;
  if (byKind.shift) {
    v.shiftSearchHorizonHours = byKind.shift.searchHorizonHours;
    if (typeof byKind.shift.maxSuccessfulShifts === "number") v.shiftAllowance = byKind.shift.maxSuccessfulShifts;
  }
  const c = byKind.cancellation;
  if (c) {
    v.cancellationFeeMode = c.mode === "fixed" ? "fixed" : "percent";
    if (c.mode === "fixed") {
      v.cancellationFeeFixedMinor = Number(c.fixedMinor);
      v.cancellationFeePercent = null;
    } else {
      v.cancellationFeePercent = c.mode === "percent" ? c.percent : 0;
      v.cancellationFeeFixedMinor = null;
    }
    v.cancellationDeadlineMinutes = c.freeUntilMinutesBefore;
  }
  // Not in the published policy schemas: the backup retention is a server setting (BACKUP_RETENTION_DAYS), and the cancellation
  // fee basis is not configurable. The wire adapter never sends them (policy payloads are strict objects).
  return { values: v, unsupported: ["backupRetentionDays"] };
}

const defined = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined && x !== null));

/** UI values to one payload per policy kind. Blank optional values are omitted so the backend default applies. */
export function policiesToWire(values: Json): Record<PolicyKind, Json> {
  const mode = values.cancellationFeeMode === "fixed" ? "fixed" : Number(values.cancellationFeePercent ?? 0) > 0 ? "percent" : "none";
  const cancellation: Json = { kind: "cancellation", mode, freeUntilMinutesBefore: values.cancellationDeadlineMinutes };
  if (mode === "fixed") cancellation.fixedMinor = String(values.cancellationFeeFixedMinor);
  if (mode === "percent") cancellation.percent = values.cancellationFeePercent;
  return {
    booking_rules: defined({ kind: "booking_rules", slotIntervalMinutes: values.gridMinutes, leadTimeMinutes: values.bookingLeadTimeMinutes, horizonDays: values.bookingHorizonDays, allowedDurationsMinutes: values.allowedDurationsMinutes, minDurationMinutes: values.minDurationMinutes, maxDurationMinutes: values.maxDurationMinutes, maxAccessoriesPerBooking: values.maxAccessoriesPerBooking, requireGame: values.requireGame }),
    showup: defined({ kind: "showup", graceMinutes: values.showUpGraceMinutes }),
    hold: defined({ kind: "hold", holdMinutes: values.holdMinutes }),
    shift: defined({ kind: "shift", searchHorizonHours: values.shiftSearchHorizonHours, maxSuccessfulShifts: values.shiftAllowance }),
    cancellation: defined(cancellation),
  };
}

/** Keys the candidate sets that differ from the effective payload. Omitted keys mean "backend default" and are not compared. */
export function changedKinds(candidate: Record<PolicyKind, Json>, current: Partial<Record<PolicyKind, Json>>): PolicyKind[] {
  return POLICY_KINDS.filter((k) => {
    const cur = current[k];
    if (!cur) return true;
    const mine = candidate[k];
    return Object.entries(mine).some(([key, val]) => JSON.stringify(cur[key]) !== JSON.stringify(val)) || (k === "cancellation" && cur.mode !== mine.mode);
  });
}

export function policyCurrent(raw: unknown): Partial<Record<PolicyKind, Json>> {
  const cur = isObj(raw) && isObj(raw.current) ? raw.current : {};
  const out: Partial<Record<PolicyKind, Json>> = {};
  for (const k of POLICY_KINDS) if (isObj(cur[k])) out[k] = cur[k] as Json;
  return out;
}

/** Sum of the per kind latest version numbers: one monotonic number for the whole settings document. */
export function policyVersion(raw: unknown): number {
  const l = isObj(raw) && isObj(raw.latestVersionNo) ? raw.latestVersionNo : {};
  return POLICY_KINDS.reduce((s, k) => s + (typeof l[k] === "number" ? (l[k] as number) : 0), 0);
}

/** Version history of the settings: one entry per published kind version, folded into the whole document. */
export function policyHistory(raw: unknown): UiConfigDoc[] {
  const rows = arr(isObj(raw) ? raw.versions : undefined).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const latest = policyVersion(raw);
  const state: Partial<Record<PolicyKind, Json>> = {};
  const out: UiConfigDoc[] = rows.map((row, i) => {
    const k = kindOf(row.payload);
    if (k) state[k] = row.payload as Json;
    const { values, unsupported } = policiesToUi(state);
    return { kind: "policies", version: latest - (rows.length - 1 - i), publishedAt: String(row.createdAt), values, unsupported };
  });
  return out.reverse();
}

export function policyFieldPath(kind: string, path: string): string {
  const leaf = path.split(".").pop() ?? path;
  return KIND_LABEL_TO_FIELDS[leaf] ?? (path ? `${kind}.${path}` : kind);
}

// ------------------------------------------------------------------ schedule (working hours)

export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
/** Backend weekday: 0 is Sunday. */
const WEEKDAY: Record<(typeof DAYS)[number], number> = { monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 0 };
const hhmm = (v: unknown) => String(v).slice(0, 5);

export function scheduleToUi(payload: unknown): { values: Json; unsupported: string[] } {
  const p = isObj(payload) ? payload : {};
  const values: Json = {};
  const weekly = arr(p.weekly);
  for (const day of DAYS) {
    const rows = weekly.filter((w) => w.weekday === WEEKDAY[day]).sort((a, b) => hhmm(a.opensLocal).localeCompare(hhmm(b.opensLocal)));
    values[day] = rows.length > 0 ? { windows: rows.map((r) => ({ open: hhmm(r.opensLocal), close: hhmm(r.closesLocal) })) } : { closed: true };
  }
  const holidays: Json[] = [];
  const closures: Json[] = [];
  const preservedExceptions: Json[] = [];
  for (const e of arr(p.exceptions)) {
    if (e.closed === false) preservedExceptions.push(e);
    else if (e.startDate === e.endDate) holidays.push({ date: e.startDate, name: typeof e.label === "string" ? e.label : "" });
    else closures.push({ from: e.startDate, to: e.endDate, reason: typeof e.label === "string" ? e.label : "" });
  }
  return { values: { ...values, holidays, closures, preservedExceptions }, unsupported: [] };
}

export function scheduleToWire(values: Json): Json {
  const weekly = DAYS.flatMap((day) => {
    const d = values[day];
    if (!isObj(d) || d.closed === true) return [];
    return arr(d.windows).flatMap((w) => (typeof w.open === "string" && typeof w.close === "string" ? [{ weekday: WEEKDAY[day], opensLocal: w.open, closesLocal: w.close, overnight: w.close < w.open }] : []));
  });
  const exceptions = [
    ...arr(values.holidays).map((h) => ({ startDate: h.date, endDate: h.date, closed: true, label: h.name })),
    ...arr(values.closures).map((c) => ({ startDate: c.from, endDate: c.to, closed: true, label: c.reason })),
    ...arr(values.preservedExceptions).map((e) => defined(e)),
  ];
  return { weekly, exceptions };
}

// ------------------------------------------------------------------ shared

/** UI resolution choice to the backend's explicit acknowledgement. */
export function resolutionToWire(resolution: unknown): Json | undefined {
  if (typeof resolution !== "string" || !resolution) return undefined;
  const label = RESOLUTIONS.find((r) => r.value === resolution)?.label ?? resolution;
  return { acknowledgeExistingBookings: true, note: label };
}
