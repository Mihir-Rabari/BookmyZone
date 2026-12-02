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
const isEditable = (l: WireLine, types: Set<string>) => l.targetKind === "station_type" && l.mode === "base" && l.playerCount === null && types.has(l.targetId);

export function pricingToUi(raw: unknown, currency: string, activeTypeIds: Set<string>): { values: Json; unsupported: string[] } {
  const lines = arr(isObj(raw) ? raw.currentLines : undefined) as unknown as WireLine[];
  const editable = lines.filter((l) => isEditable(l, activeTypeIds));
  const perType = new Map<string, Map<number, string>>();
  for (const l of editable) {
    const m = perType.get(l.targetId) ?? new Map<number, string>();
    m.set(l.durationMinutes, String(l.amountMinor));
    perType.set(l.targetId, m);
  }
  const signature = (m: Map<number, string>) => JSON.stringify([...m].sort((a, b) => a[0] - b[0]));
  const sigs = new Set([...perType.values()].map(signature));
  if (sigs.size > 1 || (perType.size > 0 && perType.size < activeTypeIds.size)) {
    throw unsupportedError("Prices differ between station types. This screen sets one tariff for every station type, so it cannot show or edit them without losing data.");
  }
  const shared = [...perType.values()][0] ?? new Map<number, string>();
  const values: Json = {
    currency,
    durationTariffs: [...shared].filter(([m]) => m !== HOUR).sort((a, b) => a[0] - b[0]).map(([minutes, amount]) => ({ minutes, priceMinor: Number(amount) })),
    playerSurcharges: [],
    preservedLines: lines.filter((l) => !isEditable(l, activeTypeIds)),
  };
  const rate = shared.get(HOUR);
  if (rate !== undefined) values.ratePerHourMinor = Number(rate);
  return { values, unsupported: ["playerSurcharges"] };
}

export function pricingToWire(values: Json, currency: string, activeTypeIds: string[]): { payload?: Json; problems: ConfigProblem[] } {
  const problems: ConfigProblem[] = [];
  if (typeof values.currency === "string" && values.currency !== currency) problems.push({ path: "currency", message: `The currency is set on the venue (${currency}) and cannot be changed here` });
  if (arr(values.playerSurcharges).length > 0) problems.push({ path: "playerSurcharges", message: "The backend tariff has no per hour player surcharge. Prices per player count are not supported on this screen" });
  if (activeTypeIds.length === 0) problems.push({ path: "lines", message: "Create a station type before setting prices" });
  if (problems.length) return { problems };
  const prices: [number, number][] = [];
  if (typeof values.ratePerHourMinor === "number") prices.push([HOUR, values.ratePerHourMinor]);
  for (const t of arr(values.durationTariffs)) prices.push([Number(t.minutes), Number(t.priceMinor)]);
  const lines = [
    ...activeTypeIds.flatMap((targetId) =>
      prices.map(([durationMinutes, amount]) => ({ targetKind: "station_type", targetId, playerCount: null, durationMinutes, amountMinor: String(amount), mode: "base" })),
    ),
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
  freeUntilMinutesBefore: "cancellationFreeUntilMinutesBefore",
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
  }
  if (byKind.showup) v.showUpGraceMinutes = byKind.showup.graceMinutes;
  if (byKind.hold) v.holdMinutes = byKind.hold.holdMinutes;
  if (byKind.shift) v.shiftSearchHorizonHours = byKind.shift.searchHorizonHours;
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
    v.cancellationFreeUntilMinutesBefore = c.freeUntilMinutesBefore;
  }
  return { values: v, unsupported: ["shiftAllowance", "allowedDurationsMinutes"] };
}

const defined = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined && x !== null));

/** UI values to one payload per policy kind. Blank optional values are omitted so the backend default applies. */
export function policiesToWire(values: Json): Record<PolicyKind, Json> {
  const mode = values.cancellationFeeMode === "fixed" ? "fixed" : Number(values.cancellationFeePercent ?? 0) > 0 ? "percent" : "none";
  const cancellation: Json = { kind: "cancellation", mode, freeUntilMinutesBefore: values.cancellationFreeUntilMinutesBefore };
  if (mode === "fixed") cancellation.fixedMinor = String(values.cancellationFeeFixedMinor);
  if (mode === "percent") cancellation.percent = values.cancellationFeePercent;
  return {
    booking_rules: defined({ kind: "booking_rules", slotIntervalMinutes: values.gridMinutes, leadTimeMinutes: values.bookingLeadTimeMinutes, horizonDays: values.bookingHorizonDays }),
    showup: defined({ kind: "showup", graceMinutes: values.showUpGraceMinutes }),
    hold: defined({ kind: "hold", holdMinutes: values.holdMinutes }),
    shift: defined({ kind: "shift", searchHorizonHours: values.shiftSearchHorizonHours }),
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
    const rows = weekly.filter((w) => w.weekday === WEEKDAY[day]);
    if (rows.length > 1) throw unsupportedError(`${day[0].toUpperCase()}${day.slice(1)} has ${rows.length} opening windows. This screen supports one window per day, so it cannot show or edit them without losing data.`);
    values[day] = rows.length === 1 ? { open: hhmm(rows[0].opensLocal), close: hhmm(rows[0].closesLocal) } : { closed: true };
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
    if (!isObj(d) || d.closed === true || typeof d.open !== "string" || typeof d.close !== "string") return [];
    return [{ weekday: WEEKDAY[day], opensLocal: d.open, closesLocal: d.close, overnight: d.close < d.open }];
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
