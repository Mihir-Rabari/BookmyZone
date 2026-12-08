/**
 * Wire adapter between the UI domain model (zod schemas in ../schemas.ts) and the published
 * backend contract (contracts/openapi.json). It wraps the HTTP transport only; the dev/test mock
 * speaks the UI model directly.
 *
 * Responsibilities (every divergence is recorded in DECISIONS.md D-010 and BLOCKERS.md):
 * 1. Path prefix: UI paths /api/v1/venues/... become /api/v1/admin/venues/....
 * 2. Resource DTOs for the implemented catalog endpoints (station-types, stations, games,
 *    accessories, assets, asset-categories, customers, maintenance): rename fields, derive
 *    status from the list filter or the archive/restore endpoint, drop null optionals.
 * 3. Versioned config (pricing, policies, schedule): see ./config.ts.
 *    Bookings, attention, live floor, calendar, payments, refunds, expenses, closing, reports, exports,
 *    rewards, plans and loyalty programs: see ./routes.ts and its mappers. Invoices, receipts, dues,
 *    invoice settings, report runs and autopay have published DTOs that equal the UI models and pass through.
 * 4. Better Auth + /me + /venues are composed into the UI Session.
 * Endpoints whose response schema the contract does not publish (or that are planned and
 * answer 501) pass through unchanged apart from the prefix.
 */
import { ApiError } from "../errors";
import type { Transport, TransportRequest } from "../transport";
import {
  changedKinds, policiesToUi, policiesToWire, policyCurrent, policyFieldPath, policyHistory, policyVersion, pricingToUi, pricingToWire,
  resolutionToWire, scheduleToUi, scheduleToWire, type ConfigArea, type ConfigProblem, type UiConfigDoc,
} from "./config";
import { createDomainRoutes, NOT_HANDLED } from "./routes";
import { auditQuery, auditToUi, consentToWire, membershipToUi, sessionQuery, sessionToUi } from "./ops";

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);


export const WIRE_PREFIX = "/api/v1/admin";
const UI_PREFIX = "/api/v1";

export const WIRE_KINDS = [
  "station-types",
  "stations",
  "games",
  "accessories",
  "assets",
  "asset-categories",
  "customers",
  "maintenance",
] as const;
export type WireKind = (typeof WIRE_KINDS)[number];
/** Kinds of the owner's pricing round. They are not in the published OpenAPI document yet, so they are routed but not part of WIRE_KINDS. */
const SIM_KINDS = ["bundles", "loyalty-pools"] as const;
type RoutedKind = WireKind | (typeof SIM_KINDS)[number];

/** UI key -> wire key, per kind. Keys not listed are not sent (contract bodies are strict). */
const REQUEST_KEYS: Record<RoutedKind, Record<string, string>> = {
  "station-types": { name: "name", description: "description" },
  stations: { name: "label", stationTypeId: "typeId", extraStationTypeIds: "extraTypeIds", capacity: "maxPlayers", online: "active" },
  games: { name: "name", pricingMode: "pricingMode", compatibleStationIds: "compatibleStationIds", compatibleAccessoryIds: "compatibleAccessoryIds" },
  accessories: { name: "name", stockTotal: "totalQty", pricingMode: "pricingMode", compatibleStationIds: "compatibleStationIds" },
  bundles: { name: "name", stationIds: "stationIds", playerCount: "playerCount", ratePerHourMinor: "ratePerHourMinor", halfHourPriceMinor: "halfHourPriceMinor", allowAccessory: "allowAccessory" },
  "loyalty-pools": {
    name: "name", thresholdHours: "thresholdHours", rewardHours: "rewardHours", repeatsPerMonth: "repeatsPerMonth", expiryDays: "expiryDays", active: "active", priority: "priority", minPlayers: "minPlayers", maxPlayers: "maxPlayers",
    includedStationTypeIds: "includedStationTypeIds", excludedStationTypeIds: "excludedStationTypeIds", includedGameIds: "includedGameIds", excludedGameIds: "excludedGameIds", includedAccessoryIds: "includedAccessoryIds", excludedAccessoryIds: "excludedAccessoryIds",
  },
  assets: {
    name: "name",
    categoryId: "categoryId",
    serialNumber: "serial",
    condition: "condition",
    warrantyUntil: "warrantyEnd",
  },
  "asset-categories": { name: "name" },
  customers: { name: "displayName", phone: "phone", email: "email", notes: "notes" },
  maintenance: { stationId: "stationId", assetId: "assetId", startAt: "startAt", endAt: "endAt", note: "reason" },
};

/** Keys where null means "clear the value" and must reach the backend. */
const idList = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

const NULLABLE_KEYS: Partial<Record<RoutedKind, string[]>> = { bundles: ["halfHourPriceMinor"], "loyalty-pools": ["repeatsPerMonth", "maxPlayers"] };

export function toWireBody(kind: RoutedKind, input: Json): Json {
  const map = REQUEST_KEYS[kind];
  const out: Json = {};
  for (const [ui, wire] of Object.entries(map)) {
    const v = input[ui];
    if (v === undefined || v === null || v === "") continue;
    out[wire] = v;
  }
  for (const key of NULLABLE_KEYS[kind] ?? []) if (input[key] === null) out[map[key]] = null;
  if (kind === "maintenance" && out.reason === undefined && typeof input.name === "string" && input.name) out.reason = input.name;
  if (kind === "maintenance" && out.reason === undefined) out.reason = "Maintenance";
  if (typeof input.expectedVersion === "number") out.expectedVersion = input.expectedVersion;
  return out;
}

type Status = "active" | "archived";

function base(w: Json, status: Status) {
  return { id: w.id, version: w.version, status, createdAt: w.createdAt, updatedAt: w.updatedAt };
}

/**
 * Reads a station list back as "whole station types" (every station of the type is in it) and the stations that are in it on their own.
 * The backend only stores stations; the type is a shortcut for all of its stations.
 */
function coverageOf(ids: string[], typeOfStation?: Map<string, string[]>): { types: string[]; stations: string[] } {
  if (!typeOfStation) return { types: [], stations: ids };
  const have = new Set(ids);
  const present = [...new Set(ids.flatMap((id) => typeOfStation.get(id) ?? []))];
  // A type is "whole" when every station that counts as it is in the list; a station with several types is covered by any whole one.
  const whole = present.filter((t) => [...typeOfStation].every(([id, tys]) => !tys.includes(t) || have.has(id)));
  return { types: whole, stations: ids.filter((id) => !(typeOfStation.get(id) ?? []).some((t) => whole.includes(t))) };
}

/** Wire item to UI item. `typeOfStation` is needed for games and accessories. */
export function toUiItem(kind: RoutedKind, w: Json, status: Status, typeOfStation?: Map<string, string[]>): Json {
  switch (kind) {
    case "station-types":
      return { ...base(w, status), name: w.name, description: w.description ?? null };
    case "stations":
      return { ...base(w, status), name: w.label, stationTypeId: w.typeId, extraStationTypeIds: Array.isArray(w.extraTypeIds) ? w.extraTypeIds : [], capacity: w.maxPlayers, online: w.active !== false };
    case "games": {
      const ids = Array.isArray(w.compatibleStationIds) ? (w.compatibleStationIds as string[]) : [];
      const cover = coverageOf(ids, typeOfStation);
      return { ...base(w, status), name: w.name, compatibleStationTypeIds: cover.types, compatibleStationIds: cover.stations, compatibleAccessoryIds: Array.isArray(w.compatibleAccessoryIds) ? (w.compatibleAccessoryIds as string[]) : [], pricingMode: w.pricingMode };
    }
    case "accessories": {
      const ids = Array.isArray(w.compatibleStationIds) ? (w.compatibleStationIds as string[]) : [];
      const cover = coverageOf(ids, typeOfStation);
      return { ...base(w, status), name: w.name, stockTotal: w.totalQty, pricingMode: w.pricingMode, ...(typeOfStation ? { compatibleStationTypeIds: cover.types, compatibleStationIds: cover.stations } : {}) };
    }
    case "bundles":
      return { ...base(w, status), name: w.name, stationIds: Array.isArray(w.stationIds) ? w.stationIds : [], playerCount: Number(w.playerCount), ratePerHourMinor: Number(w.ratePerHourMinor), halfHourPriceMinor: w.halfHourPriceMinor === null || w.halfHourPriceMinor === undefined ? null : Number(w.halfHourPriceMinor), allowAccessory: w.allowAccessory === true };
    case "loyalty-pools":
      return {
        // The list only holds loyalties that were not removed; switched-off ones are `active: false`.
        ...base(w, "active"),
        name: w.name,
        thresholdHours: Number(w.thresholdHours),
        rewardHours: Number(w.rewardHours),
        repeatsPerMonth: w.repeatsPerMonth === null || w.repeatsPerMonth === undefined ? null : Number(w.repeatsPerMonth),
        expiryDays: Number(w.expiryDays ?? 90),
        includedStationTypeIds: idList(w.includedStationTypeIds),
        excludedStationTypeIds: idList(w.excludedStationTypeIds),
        includedGameIds: idList(w.includedGameIds),
        excludedGameIds: idList(w.excludedGameIds),
        includedAccessoryIds: idList(w.includedAccessoryIds),
        excludedAccessoryIds: idList(w.excludedAccessoryIds),
        minPlayers: Number(w.minPlayers ?? 1),
        maxPlayers: w.maxPlayers === null || w.maxPlayers === undefined ? null : Number(w.maxPlayers),
        priority: Number(w.priority ?? 100),
        active: w.active !== false,
      };
    case "assets":
      return {
        ...base(w, status),
        name: w.name,
        categoryId: w.categoryId,
        serialNumber: w.serial ?? null,
        condition: w.condition ?? "good",
        warrantyUntil: w.warrantyEnd ?? null,
      };
    case "asset-categories":
      return { ...base(w, status), name: w.name };
    case "customers":
      return {
        ...base(w, status),
        name: w.displayName,
        phone: w.phone ?? "",
        email: w.email ?? null,
        notes: w.notes ?? null,
        ...(isObj(w.totalSpend) ? { totalSpend: w.totalSpend } : {}),
        ...(typeof w.bookingCount === "number" ? { bookingCount: w.bookingCount } : {}),
      };
    case "maintenance":
      return {
        ...base(w, w.status === "cancelled" ? "archived" : "active"),
        name: w.reason,
        stationId: w.stationId ?? null,
        assetId: w.assetId ?? null,
        startAt: w.startAt,
        endAt: w.endAt,
        note: w.reason ?? null,
      };
  }
}

// Admin-only product (U-12): only organization and venue administrator grants give access. Any other grant (for example a legacy staff grant) is ignored.
const ROLE: Record<string, "owner" | "manager"> = { org_admin: "owner", venue_admin: "manager" };
const RANK = ["manager", "owner"] as const;
type UiRole = (typeof RANK)[number];

/** Strongest role among the grants that apply to `venueId`: its own grants plus organization wide ones (venueId null). */
function roleFor(grants: Json[], venueId: string): UiRole | null {
  let role: UiRole | null = null;
  for (const g of grants) {
    if (g.venueId != null && String(g.venueId) !== venueId) continue;
    const r = ROLE[String(g.role)];
    if (r && (role === null || RANK.indexOf(r) > RANK.indexOf(role))) role = r;
  }
  return role;
}

export function composeSession(auth: unknown, me: unknown, venues: unknown) {
  const a = isObj(auth) ? auth : null;
  const user = a && isObj(a.user) ? a.user : null;
  if (!user || !isObj(me)) throw new ApiError({ status: 401, code: "AUTH_REQUIRED", message: "Not signed in" });
  const grants = Array.isArray(me.grants) ? me.grants.filter(isObj) : [];
  const allItems = isObj(venues) && Array.isArray(venues.items) ? venues.items.filter(isObj) : [];
  // Venues without an administrator grant are not accessible in this product.
  const scoped = allItems.map((v) => ({ v, r: roleFor(grants, String(v.id)) }));
  const items = scoped.filter((x) => x.r !== null).map((x) => x.v);
  const venueRoles = Object.fromEntries(scoped.filter((x): x is { v: Json; r: UiRole } => x.r !== null).map((x) => [String(x.v.id), x.r]));
  // `user.role` is the fallback for callers that do not know the active venue: the weakest administrator role the user holds anywhere. A user with no administrator grant has no venues and sees the no-access state.
  const roles = Object.values(venueRoles);
  const role: UiRole = roles.length ? roles.reduce((m, r) => (RANK.indexOf(r) < RANK.indexOf(m) ? r : m)) : "manager";
  return {
    user: { id: String(me.userId ?? user.id), name: String(user.name ?? me.email ?? ""), email: String(me.email ?? user.email ?? ""), role },
    venues: items.map((v) => ({ id: String(v.id), name: String(v.name ?? v.id), timezone: String(v.timezone) })),
    venueRoles,
    mfaVerified: me.mfaVerified === true,
    ...(me.mustChangePassword === true ? { mustChangePassword: true } : {}),
  };
}

/** Field errors come back keyed by wire names; forms use UI names. */
function renameFieldErrors(kind: RoutedKind, e: unknown): unknown {
  if (!(e instanceof ApiError) || !e.fieldErrors) return e;
  const back = Object.fromEntries(Object.entries(REQUEST_KEYS[kind]).map(([ui, wire]) => [wire, ui]));
  const fieldErrors: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(e.fieldErrors)) fieldErrors[back[k] ?? k] = v;
  return new ApiError({ status: e.status, code: e.code, message: e.message, fieldErrors, correlationId: e.correlationId, retryAfterSeconds: e.retryAfterSeconds, details: e.details });
}

const POLICY_LABEL: Record<string, string> = { booking_rules: "booking rules", showup: "show-up grace", hold: "payment hold", shift: "shift search", cancellation: "cancellation fee" };
const ACTIVE_KINDS = new Set<RoutedKind>(["station-types", "stations", "games", "accessories", "bundles", "loyalty-pools", "asset-categories"]);
const CONFIG_PATH = new RegExp(`^${UI_PREFIX}/venues/([^/]+)/(pricing|policies|schedule)(?:/(versions|preview))?$`);
const OPS_PATH = new RegExp(
  `^${UI_PREFIX}/venues/([^/]+)/(sessions|audit|memberships(?:/[^/]+(?:/(?:renew|cancel-renewal|consent))?)?|customers/[^/]+/memberships)$`,
);
const RESOURCE_PATH = new RegExp(`^${UI_PREFIX}/venues/([^/]+)/(${[...WIRE_KINDS, ...SIM_KINDS].join("|")})(?:/([^/]+?)(?:/(archive|restore))?)?$`);

/** True for the backend's "enroll an authenticator first" answer (401 MFA_REQUIRED, details.reason enrollment_required). */
export function isEnrollmentRequired(e: unknown): boolean {
  return e instanceof ApiError && e.code === "MFA_REQUIRED" && isObj(e.details) && e.details.reason === "enrollment_required";
}

/** Wrap a transport so UI-model requests are served by the published backend contract. */
export function createWireTransport(inner: Transport): Transport {
  /** The UI calls loyalty pools `loyalty-pools`; the contract serves them at `loyalty/pools`. */
  const wirePath = (p: string) => (p.startsWith(`${UI_PREFIX}/`) ? `${WIRE_PREFIX}${p.slice(UI_PREFIX.length)}`.replace(/\/loyalty-pools(?=\/|$)/, "/loyalty/pools") : p);

  async function session(): Promise<unknown> {
    const auth = await inner.request({ method: "GET", path: "/api/auth/get-session" });
    if (!auth) throw new ApiError({ status: 401, code: "AUTH_REQUIRED", message: "Not signed in" });
    const me = await inner.request({ method: "GET", path: `${WIRE_PREFIX}/me` });
    // While a temporary password is pending the backend answers every route except /me with 403 PASSWORD_CHANGE_REQUIRED.
    const venues = isObj(me) && me.mustChangePassword === true ? { items: [] } : await inner.request({ method: "GET", path: `${WIRE_PREFIX}/venues` });
    return composeSession(auth, me, venues);
  }

  /** Every station with all the types it counts as: the primary type first, then the extra ones. */
  /** A game is ticked by a station's own type; the extra categories (VR, wheel) follow from the stations and accessories, so they are not offered as whole-type shortcuts. */
  async function ownTypes(venue: string): Promise<Map<string, string[]>> {
    return new Map([...(await stationTypes(venue))].map(([s, t]) => [s, t.slice(0, 1)]));
  }

  async function stationTypes(venue: string): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const page = (await inner.request({
        method: "GET",
        path: `${WIRE_PREFIX}/venues/${venue}/stations`,
        query: { status: "all", limit: 100, cursor },
      })) as { items?: Json[]; nextCursor?: string | null };
      for (const s of page.items ?? []) map.set(String(s.id), [String(s.typeId), ...(Array.isArray(s.extraTypeIds) ? (s.extraTypeIds as unknown[]).map(String) : [])]);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return map;
  }

  async function archivedIds(venue: string, kind: RoutedKind): Promise<Set<string>> {
    const page = (await inner.request({
      method: "GET",
      path: `${WIRE_PREFIX}/venues/${venue}/${kind}`,
      query: { status: "archived", limit: 100 },
    })) as { items?: Json[] };
    return new Set((page.items ?? []).map((i) => String(i.id)));
  }

  /** UI game and accessory input carries station type ids; the contract wants station ids. */
  async function expandGameBody(kind: RoutedKind, venue: string, input: Json, body: Json): Promise<Json> {
    const types = Array.isArray(input.compatibleStationTypeIds) ? (input.compatibleStationTypeIds as string[]) : null;
    const picked = Array.isArray(input.compatibleStationIds) ? new Set(input.compatibleStationIds as string[]) : null;
    if (!types && !picked) return body;
    const map = await stationTypes(venue);
    // Bookings are made on stations, so the contract stores stations: every station of a whole type, plus the stations picked one by one.
    return { ...body, compatibleStationIds: [...map].filter(([s, tys]) => tys.some((t) => types?.includes(t)) || picked?.has(s)).map(([s]) => s) };
  }

  const get = (path: string, query?: TransportRequest["query"]) => inner.request({ method: "GET", path: `${WIRE_PREFIX}${path}`, query });

  /**
   * The renewal price is the newest version of the plan (what autopay charges, backend Round 3). The membership detail does not carry it,
   * so read the plan. A failed lookup leaves it unknown: the UI then claims no price change.
   */
  async function withRenewalPrice(venue: string, w: Json): Promise<Json> {
    const ui = membershipToUi(w);
    if (typeof w.planId !== "string") return ui;
    try {
      const plan = (await get(`/venues/${venue}/membership-plans/${encodeURIComponent(w.planId)}`)) as Json;
      const renewable = { planRenewable: plan.renewable !== false };
      if (typeof plan.priceMinor === "string" && /^\d+$/.test(plan.priceMinor)) {
        return { ...ui, ...renewable, renewalPrice: { amountMinor: plan.priceMinor, currency: typeof w.priceCurrency === "string" ? w.priceCurrency : "INR" } };
      }
      return { ...ui, ...renewable };
    } catch {
      /* unknown */
    }
    return ui;
  }

  async function venueCurrency(venue: string): Promise<string> {
    const page = (await get("/venues")) as { items?: Json[] };
    const v = (page.items ?? []).find((x) => x.id === venue);
    if (!v || typeof v.currency !== "string") throw new ApiError({ status: 502, code: "CONTRACT_MISMATCH", message: "The venue list has no currency for this venue" });
    return v.currency;
  }

  async function activeStationTypeIds(venue: string): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const page = (await get(`/venues/${venue}/station-types`, { status: "active", limit: 100, cursor })) as { items?: Json[]; nextCursor?: string | null };
      for (const t of page.items ?? []) ids.push(String(t.id));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return ids;
  }

  /** Most players one station of each active station type seats; a type with no active station is absent. */
  async function stationTypeSeats(venue: string): Promise<Map<string, number>> {
    const max = new Map<string, number>();
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const page = (await get(`/venues/${venue}/stations`, { status: "active", limit: 100, cursor })) as { items?: Json[]; nextCursor?: string | null };
      for (const s of page.items ?? []) {
        if (s.active === false) continue;
        const t = String(s.typeId);
        max.set(t, Math.max(max.get(t) ?? 0, Number(s.maxPlayers) || 0));
      }
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return max;
  }

  const domain = createDomainRoutes(inner);
  const rows = (raw: unknown): Json[] => (isObj(raw) && Array.isArray(raw.versions) ? raw.versions.filter(isObj) : []);

  async function configDoc(venue: string, area: ConfigArea): Promise<UiConfigDoc> {
    const raw = (await get(`/venues/${venue}/${area}`)) as Json;
    const latest = rows(raw).map((r) => String(r.createdAt)).sort().pop() ?? null;
    if (area === "pricing") {
      const { values, unsupported } = pricingToUi(raw, await venueCurrency(venue), new Set(await activeStationTypeIds(venue)), await stationTypeSeats(venue));
      const version = typeof raw.latestVersionNo === "number" ? raw.latestVersionNo : 0;
      const row = rows(raw).find((r) => r.versionNo === version);
      return { kind: area, version, publishedAt: row ? String(row.createdAt) : null, values, unsupported };
    }
    if (area === "policies") {
      const { values, unsupported } = policiesToUi(policyCurrent(raw));
      return { kind: area, version: policyVersion(raw), publishedAt: latest, values, unsupported };
    }
    const current = rows(raw).find((r) => r.id === raw.currentVersionId)?.payload ?? raw.current;
    const { values, unsupported } = scheduleToUi(current);
    return { kind: area, version: typeof raw.latestVersionNo === "number" ? raw.latestVersionNo : 0, publishedAt: latest, values, unsupported };
  }

  async function configHistory(venue: string, area: ConfigArea): Promise<UiConfigDoc[]> {
    const raw = (await get(`/venues/${venue}/${area}`)) as Json;
    if (area === "policies") return policyHistory(raw);
    const cur = area === "pricing" ? await configDoc(venue, area) : null;
    return rows(raw)
      .sort((a, b) => Number(b.versionNo) - Number(a.versionNo))
      .map((r) => {
        let values: Json = {};
        if (area === "schedule") {
          try {
            values = scheduleToUi(r.payload).values;
          } catch {
            values = {};
          }
        } else if (cur && r.id === raw.currentVersionId) values = cur.values;
        return { kind: area, version: Number(r.versionNo), publishedAt: String(r.createdAt), values };
      });
  }

  const fieldErrorsOf = (problems: ConfigProblem[]) => {
    const fe: Record<string, string[]> = {};
    for (const p of problems) (fe[p.path] ??= []).push(p.message);
    return fe;
  };

  /** UI candidate values to the payloads the backend validates, one per publishable unit. */
  async function candidates(venue: string, area: ConfigArea, values: Json): Promise<{ unit: string; payload: Json }[] | ConfigProblem[]> {
    if (area === "pricing") {
      const w = pricingToWire(values, await venueCurrency(venue), await activeStationTypeIds(venue), await stationTypeSeats(venue));
      return w.payload ? [{ unit: "pricing", payload: w.payload }] : w.problems;
    }
    if (area === "schedule") return [{ unit: "schedule", payload: scheduleToWire(values) }];
    const wire = policiesToWire(values);
    const raw = (await get(`/venues/${venue}/policies`)) as Json;
    return changedKinds(wire, policyCurrent(raw)).map((k) => ({ unit: k, payload: wire[k] }));
  }
  const isProblems = (c: { unit: string; payload: Json }[] | ConfigProblem[]): c is ConfigProblem[] => c.length > 0 && "path" in c[0];

  async function configPreview(venue: string, area: ConfigArea, values: Json, effectiveAt?: string) {
    const c = await candidates(venue, area, values);
    if (isProblems(c)) return { affectedBookingIds: [], validationErrors: c };
    const affected = new Set<string>();
    const validationErrors: ConfigProblem[] = [];
    for (const { unit, payload } of c) {
      const r = (await inner.request({ method: "POST", path: `${WIRE_PREFIX}/venues/${venue}/${area}/preview`, body: { payload, ...(effectiveAt ? { effectiveAt } : {}) } })) as { affectedBookingIds?: string[]; validationErrors?: Json[] };
      for (const id of r.affectedBookingIds ?? []) affected.add(id);
      for (const e of r.validationErrors ?? []) {
        const path = String(e.path ?? "");
        validationErrors.push({ path: area === "policies" ? policyFieldPath(unit, path) : path || unit, message: String(e.message ?? "Invalid") });
      }
    }
    return { affectedBookingIds: [...affected], validationErrors };
  }

  async function configPublish(venue: string, area: ConfigArea, req: TransportRequest) {
    const body = isObj(req.body) ? req.body : {};
    const values = isObj(body.values) ? body.values : {};
    const expectedVersion = typeof body.expectedVersion === "number" ? body.expectedVersion : 0;
    const resolution = resolutionToWire(body.resolution);
    const effectiveAt = typeof body.effectiveAt === "string" ? body.effectiveAt : undefined;
    const c = await candidates(venue, area, values);
    if (isProblems(c)) throw new ApiError({ status: 400, code: "INVALID_CONFIG", message: "Configuration is invalid", fieldErrors: fieldErrorsOf(c) });
    const raw = (await get(`/venues/${venue}/${area}`)) as Json;
    const publish = async (payload: Json, expected: number, unit: string) => {
      try {
        await inner.request({
          method: "POST",
          path: `${WIRE_PREFIX}/venues/${venue}/${area}/versions`,
          body: { expectedVersion: expected, payload, ...(effectiveAt ? { effectiveAt } : {}), ...(resolution ? { resolution } : {}) },
          idempotencyKey: req.idempotencyKey ? (area === "policies" ? `${req.idempotencyKey}:${unit}` : req.idempotencyKey) : undefined,
        });
      } catch (e) {
        if (e instanceof ApiError && e.fieldErrors && area === "policies") {
          throw new ApiError({ ...e, message: e.message, fieldErrors: Object.fromEntries(Object.entries(e.fieldErrors).map(([k, v]) => [policyFieldPath(unit, k), v])) });
        }
        throw e;
      }
    };
    if (area === "policies") {
      const current = policyVersion(raw);
      if (current !== expectedVersion) throw new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "A newer configuration version exists; reload and retry", details: { currentVersion: current } });
      const latest = isObj(raw.latestVersionNo) ? raw.latestVersionNo : {};
      const done: string[] = [];
      for (const { unit, payload } of c) {
        try {
          await publish(payload, typeof latest[unit] === "number" ? (latest[unit] as number) : 0, unit);
          done.push(unit);
        } catch (e) {
          // Nothing is live yet: the original error is accurate. Otherwise ANY failure (HTTP, network
          // or unexpected) must carry which kinds are already live, or the caller loses that fact.
          if (done.length === 0) throw e;
          const rest = c.map((x) => x.unit).filter((u) => !done.includes(u));
          const name = (u: string) => POLICY_LABEL[u] ?? u;
          const api = e instanceof ApiError ? e : null;
          const lost = api?.status === 0 ? ` The connection failed, so ${name(unit)} may or may not have been saved.` : "";
          throw new ApiError({
            status: api?.status ?? 0,
            code: "CONFIG_PARTIAL_PUBLISH",
            message: `Only part of the settings was published. Published: ${done.map(name).join(", ")}. Not published: ${rest.map(name).join(", ")}.${lost} Reload the latest version and publish the remaining changes again.`,
            correlationId: api?.correlationId,
            details: { published: done, notPublished: rest, cause: api?.code ?? "UNKNOWN" },
          });
        }
      }
    } else {
      await publish(c[0].payload, expectedVersion, area);
    }
    return configDoc(venue, area);
  }

  return {
    async request(req: TransportRequest): Promise<unknown> {
      const { path } = req;

      // ---- auth (Better Auth) ----
      if (path === "/api/auth/get-session") return session();
      if (path === "/api/auth/sign-in/email") {
        const res = await inner.request(req);
        if (isObj(res) && res.twoFactorRedirect) return { status: "mfa_required" };
        try {
          return { status: "ok", session: await session() };
        } catch (e) {
          // The password was right but the account has no authenticator yet: /me answers 401 MFA_REQUIRED
          // with details.reason "enrollment_required". That is not a failed login (B-009).
          if (isEnrollmentRequired(e)) return { status: "mfa_enrollment_required" };
          throw e;
        }
      }
      if (path === "/api/auth/two-factor/verify-totp") {
        await inner.request(req);
        return session();
      }
      // Enrollment endpoints return data the UI needs (provisioning URI, backup codes): pass through.
      if (path === "/api/auth/two-factor/enable" || path === "/api/auth/two-factor/get-totp-uri") return inner.request(req);
      if (path.startsWith("/api/auth/")) {
        await inner.request(req);
        return { ok: true };
      }

      // ---- versioned config ----
      const cm = CONFIG_PATH.exec(path);
      if (cm) {
        const [, venue, areaRaw, sub] = cm;
        const area = areaRaw as ConfigArea;
        if (req.method === "GET" && !sub) return configDoc(venue, area);
        if (req.method === "GET" && sub === "versions") return configHistory(venue, area);
        if (req.method === "POST" && sub === "preview") return configPreview(venue, area, isObj(req.body) && isObj(req.body.values) ? req.body.values : {}, isObj(req.body) && typeof req.body.effectiveAt === "string" ? req.body.effectiveAt : undefined);
        if (req.method === "POST" && sub === "versions") return configPublish(venue, area, req);
      }

      // ---- operations endpoints with published DTOs (sessions, memberships, audit) ----
      const op = OPS_PATH.exec(path);
      if (op) {
        const [, venue, rest] = op;
        const out = { ...req, path: wirePath(path) };
        if (rest === "sessions" && req.method === "GET") {
          const page = (await inner.request({ ...out, query: sessionQuery(req.query) })) as { items: Json[]; nextCursor: string | null };
          const names = new Map<string, string>();
          await Promise.all(
            [...new Set(page.items.map((i) => String(i.customerId)))].map(async (cid) => {
              try {
                names.set(cid, String(((await get(`/venues/${venue}/customers/${cid}`)) as Json).displayName ?? ""));
              } catch {
                /* the name stays unknown; the row still shows */
              }
            }),
          );
          return { items: page.items.map((w) => sessionToUi(w, names.get(String(w.customerId)) || "Customer name unavailable")), nextCursor: page.nextCursor ?? null };
        }
        if (rest === "audit" && req.method === "GET") {
          const venues = (await get("/venues")) as { items?: Json[] };
          const tz = String((venues.items ?? []).find((v) => v.id === venue)?.timezone ?? "UTC");
          const page = (await inner.request({ ...out, query: auditQuery(req.query, tz) })) as { items: Json[]; nextCursor: string | null };
          return { items: page.items.map(auditToUi), nextCursor: page.nextCursor ?? null };
        }
        if (rest === "memberships" && req.method === "GET") {
          const page = (await inner.request(out)) as { items: Json[]; nextCursor: string | null };
          return { items: page.items.map(membershipToUi), nextCursor: page.nextCursor ?? null };
        }
        if (rest.endsWith("/consent")) {
          // The response is the consent record, not the membership: send it, then read the membership again.
          const mid = rest.split("/")[1];
          await inner.request({ ...out, body: consentToWire(req.body) });
          return withRenewalPrice(venue, (await get(`/venues/${venue}/memberships/${mid}`)) as Json);
        }
        if (rest.startsWith("customers/") && req.method === "POST") {
          // The UI picks a plan (its field is named planVersionId for the mock). The backend sells an immutable plan
          // version, so resolve the plan's current version first. Sending the plan id answers 404 "Plan version not found".
          const b = isObj(req.body) ? req.body : {};
          const plan = (await get(`/venues/${venue}/membership-plans/${encodeURIComponent(String(b.planVersionId ?? ""))}`)) as Json;
          if (typeof plan.planVersionId !== "string") throw new ApiError({ status: 502, code: "CONTRACT_MISMATCH", message: "The plan response has no current version" });
          return membershipToUi((await inner.request({ ...out, body: { ...b, planVersionId: plan.planVersionId } })) as Json);
        }
        if (rest.startsWith("customers/") && req.method === "GET") {
          const items: Json[] = [];
          let cursor: string | undefined;
          for (let i = 0; i < 10; i++) {
            const page = (await inner.request({ ...out, query: { ...req.query, limit: 100, cursor } })) as { items: Json[]; nextCursor: string | null };
            items.push(...page.items);
            if (!page.nextCursor) break;
            cursor = page.nextCursor;
          }
          return items.map(membershipToUi);
        }
        const one = (await inner.request(out)) as Json;
        return req.method === "GET" && /^memberships\/[^/]+$/.test(rest) ? withRenewalPrice(venue, one) : membershipToUi(one);
      }

      // ---- bookings, floor, finance and programs ----
      const handled = await domain.handle(req);
      if (handled !== NOT_HANDLED) return handled;

      // ---- implemented catalog resources ----
      const m = RESOURCE_PATH.exec(path);
      if (m) {
        const [, venue, kindRaw, rid, action] = m;
        const kind = kindRaw as RoutedKind;
        const out = { ...req, path: wirePath(path) };

        if (kind === "loyalty-pools") {
          const toUi = (w: unknown) => toUiItem(kind, w as Json, "active");
          if (req.method === "GET" && !rid) {
            const page = (await inner.request({ ...out, query: { limit: req.query?.limit, cursor: req.query?.cursor } })) as { items: Json[]; nextCursor: string | null };
            const want = req.query?.status;
            return { items: page.items.map(toUi).filter((i) => !want || want === "all" || (i as { status: string }).status === want), nextCursor: page.nextCursor ?? null };
          }
          if (req.method === "GET") {
            // The contract has no single pool read: find it in the list.
            const page = (await inner.request({ ...out, path: out.path.replace(/\/[^/]+$/, "") })) as { items: Json[] };
            const hit = page.items.find((i) => i.id === rid);
            if (!hit) throw new ApiError({ status: 404, code: "NOT_FOUND", message: "Loyalty pool not found" });
            return toUi(hit);
          }
          if (req.method === "POST" && rid === "preview" && isObj(req.body)) {
            // A draft: the same fields as a save, plus the id of the loyalty being edited. Nothing is stored.
            const draft: Json = { ...toWireBody(kind, req.body), ...(typeof req.body.id === "string" ? { id: req.body.id } : {}) };
            try {
              return await inner.request({ ...out, body: draft });
            } catch (e) {
              throw renameFieldErrors(kind, e);
            }
          }
          if (req.method === "POST" && rid && action === "archive") {
            // Removes the loyalty from the list. Free hours it already granted stay redeemable until they expire.
            const exp = isObj(req.body) ? req.body.expectedVersion : undefined;
            return toUi(await inner.request({ ...out, body: typeof exp === "number" ? { expectedVersion: exp } : {} }));
          }
          if (req.method === "POST" && rid && action === "restore") {
            throw new ApiError({ status: 422, code: "RESOURCE_INACTIVE", message: "A removed loyalty cannot be restored. Create it again, or switch a loyalty off instead of removing it." });
          }
          if ((req.method === "POST" || req.method === "PATCH") && isObj(req.body)) {
            let body = toWireBody(kind, req.body);
            if (req.method === "POST" && !("active" in body)) body = { ...body, active: true };
            try {
              return toUi(await inner.request({ ...out, body }));
            } catch (e) {
              throw renameFieldErrors(kind, e);
            }
          }
        }
        if (req.method === "GET" && !rid) {
          const rawStatus = req.query?.status;
          const status = rawStatus === "active" || rawStatus === "archived" ? rawStatus : "all";
          const page = (await inner.request({ ...out, query: { ...req.query, status } })) as { items: Json[]; nextCursor: string | null };
          const archived = status === "all" && kind !== "maintenance" ? await archivedIds(venue, kind) : new Set<string>();
          const types = kind === "games" ? await ownTypes(venue) : kind === "accessories" ? await stationTypes(venue) : undefined;
          return {
            items: page.items.map((w) => toUiItem(kind, w, status === "archived" || archived.has(String(w.id)) ? "archived" : "active", types)),
            nextCursor: page.nextCursor ?? null,
          };
        }
        if (req.method === "GET" && rid) {
          const w = (await inner.request(out)) as Json;
          const archived = kind === "maintenance" ? new Set<string>() : await archivedIds(venue, kind);
          return toUiItem(kind, w, archived.has(String(w.id)) ? "archived" : "active", kind === "games" ? await ownTypes(venue) : kind === "accessories" ? await stationTypes(venue) : undefined);
        }
        if (req.method === "POST" && rid && (action === "archive" || action === "restore")) {
          const exp = isObj(req.body) ? req.body.expectedVersion : undefined;
          if (kind === "maintenance") {
            // The contract has no archive endpoint for maintenance; cancelling is the equivalent.
            const w = (await inner.request({
              ...req,
              method: "PATCH",
              path: wirePath(`${UI_PREFIX}/venues/${venue}/maintenance/${rid}`),
              body: { status: action === "archive" ? "cancelled" : "scheduled", expectedVersion: exp },
            })) as Json;
            return toUiItem(kind, w, "active");
          }
          const w = (await inner.request({ ...out, body: typeof exp === "number" ? { expectedVersion: exp } : {} })) as Json;
          return toUiItem(kind, w, action === "archive" ? "archived" : "active");
        }
        if ((req.method === "POST" || req.method === "PATCH") && isObj(req.body)) {
          let body = toWireBody(kind, req.body);
          if (kind === "games" || kind === "accessories") body = await expandGameBody(kind, venue, req.body, body);
          if (req.method === "POST" && ACTIVE_KINDS.has(kind) && !("active" in body)) body = { ...body, active: true };
          if (req.method === "POST" && (kind === "games" || kind === "accessories") && !("pricingMode" in body)) body.pricingMode = "addon";
          let w: Json;
          try {
            w = (await inner.request({ ...out, body })) as Json;
          } catch (e) {
            throw renameFieldErrors(kind, e);
          }
          return toUiItem(kind, w, "active", kind === "games" ? await ownTypes(venue) : kind === "accessories" ? await stationTypes(venue) : undefined);
        }
      }

      return inner.request({ ...req, path: wirePath(path) });
    },
  };
}
