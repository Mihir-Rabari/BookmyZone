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
 * 3. Better Auth + /me + /venues are composed into the UI Session.
 * Endpoints whose response schema the contract does not publish (or that are planned and
 * answer 501) pass through unchanged apart from the prefix.
 */
import { ApiError } from "../errors";
import type { Transport, TransportRequest } from "../transport";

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

/** UI key -> wire key, per kind. Keys not listed are not sent (contract bodies are strict). */
const REQUEST_KEYS: Record<WireKind, Record<string, string>> = {
  "station-types": { name: "name", description: "description" },
  stations: { name: "label", stationTypeId: "typeId", capacity: "maxPlayers", online: "active" },
  games: { name: "name", pricingMode: "pricingMode", compatibleStationIds: "compatibleStationIds" },
  accessories: { name: "name", stockTotal: "totalQty", pricingMode: "pricingMode" },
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

export function toWireBody(kind: WireKind, input: Json): Json {
  const map = REQUEST_KEYS[kind];
  const out: Json = {};
  for (const [ui, wire] of Object.entries(map)) {
    const v = input[ui];
    if (v === undefined || v === null || v === "") continue;
    out[wire] = v;
  }
  if (kind === "maintenance" && out.reason === undefined && typeof input.name === "string" && input.name) out.reason = input.name;
  if (kind === "maintenance" && out.reason === undefined) out.reason = "Maintenance";
  if (typeof input.expectedVersion === "number") out.expectedVersion = input.expectedVersion;
  return out;
}

type Status = "active" | "archived";

function base(w: Json, status: Status) {
  return { id: w.id, version: w.version, status, createdAt: w.createdAt, updatedAt: w.updatedAt };
}

/** Wire item to UI item. `typeOfStation` is needed for games only. */
export function toUiItem(kind: WireKind, w: Json, status: Status, typeOfStation?: Map<string, string>): Json {
  switch (kind) {
    case "station-types":
      return { ...base(w, status), name: w.name, description: w.description ?? null };
    case "stations":
      return { ...base(w, status), name: w.label, stationTypeId: w.typeId, capacity: w.maxPlayers, online: w.active !== false };
    case "games": {
      const ids = Array.isArray(w.compatibleStationIds) ? (w.compatibleStationIds as string[]) : [];
      const types = [...new Set(ids.map((id) => typeOfStation?.get(id)).filter((x): x is string => !!x))];
      return { ...base(w, status), name: w.name, compatibleStationTypeIds: types, pricingMode: w.pricingMode };
    }
    case "accessories":
      return { ...base(w, status), name: w.name, stockTotal: w.totalQty, pricingMode: w.pricingMode };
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
      return { ...base(w, status), name: w.displayName, phone: w.phone ?? "", email: w.email ?? null, notes: w.notes ?? null };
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

const ROLE: Record<string, "owner" | "manager" | "operator"> = { org_admin: "owner", venue_admin: "manager", staff: "operator" };
const RANK = ["operator", "manager", "owner"] as const;

export function composeSession(auth: unknown, me: unknown, venues: unknown) {
  const a = isObj(auth) ? auth : null;
  const user = a && isObj(a.user) ? a.user : null;
  if (!user || !isObj(me)) throw new ApiError({ status: 401, code: "AUTH_REQUIRED", message: "Not signed in" });
  const grants = Array.isArray(me.grants) ? me.grants.filter(isObj) : [];
  let role: (typeof RANK)[number] = "operator";
  for (const g of grants) {
    const r = ROLE[String(g.role)];
    if (r && RANK.indexOf(r) > RANK.indexOf(role)) role = r;
  }
  const items = isObj(venues) && Array.isArray(venues.items) ? venues.items.filter(isObj) : [];
  return {
    user: { id: String(me.userId ?? user.id), name: String(user.name ?? me.email ?? ""), email: String(me.email ?? user.email ?? ""), role },
    venues: items.map((v) => ({ id: String(v.id), name: String(v.name ?? v.id), timezone: String(v.timezone) })),
    mfaVerified: me.mfaVerified === true,
  };
}

/** Field errors come back keyed by wire names; forms use UI names. */
function renameFieldErrors(kind: WireKind, e: unknown): unknown {
  if (!(e instanceof ApiError) || !e.fieldErrors) return e;
  const back = Object.fromEntries(Object.entries(REQUEST_KEYS[kind]).map(([ui, wire]) => [wire, ui]));
  const fieldErrors: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(e.fieldErrors)) fieldErrors[back[k] ?? k] = v;
  return new ApiError({ status: e.status, code: e.code, message: e.message, fieldErrors, correlationId: e.correlationId, retryAfterSeconds: e.retryAfterSeconds, details: e.details });
}

const ACTIVE_KINDS = new Set<WireKind>(["station-types", "stations", "games", "accessories", "asset-categories"]);
const RESOURCE_PATH = new RegExp(`^${UI_PREFIX}/venues/([^/]+)/(${WIRE_KINDS.join("|")})(?:/([^/]+?)(?:/(archive|restore))?)?$`);

/** Wrap a transport so UI-model requests are served by the published backend contract. */
export function createWireTransport(inner: Transport): Transport {
  const wirePath = (p: string) => (p.startsWith(`${UI_PREFIX}/`) ? `${WIRE_PREFIX}${p.slice(UI_PREFIX.length)}` : p);

  async function session(): Promise<unknown> {
    const auth = await inner.request({ method: "GET", path: "/api/auth/get-session" });
    if (!auth) throw new ApiError({ status: 401, code: "AUTH_REQUIRED", message: "Not signed in" });
    const [me, venues] = await Promise.all([
      inner.request({ method: "GET", path: `${WIRE_PREFIX}/me` }),
      inner.request({ method: "GET", path: `${WIRE_PREFIX}/venues` }),
    ]);
    return composeSession(auth, me, venues);
  }

  async function stationTypes(venue: string): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const page = (await inner.request({
        method: "GET",
        path: `${WIRE_PREFIX}/venues/${venue}/stations`,
        query: { status: "all", limit: 100, cursor },
      })) as { items?: Json[]; nextCursor?: string | null };
      for (const s of page.items ?? []) map.set(String(s.id), String(s.typeId));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return map;
  }

  async function archivedIds(venue: string, kind: WireKind): Promise<Set<string>> {
    const page = (await inner.request({
      method: "GET",
      path: `${WIRE_PREFIX}/venues/${venue}/${kind}`,
      query: { status: "archived", limit: 100 },
    })) as { items?: Json[] };
    return new Set((page.items ?? []).map((i) => String(i.id)));
  }

  /** UI game input carries station type ids; the contract wants station ids. */
  async function expandGameBody(venue: string, input: Json, body: Json): Promise<Json> {
    const types = input.compatibleStationTypeIds;
    if (!Array.isArray(types)) return body;
    const map = await stationTypes(venue);
    return { ...body, compatibleStationIds: [...map].filter(([, t]) => types.includes(t)).map(([s]) => s) };
  }

  return {
    async request(req: TransportRequest): Promise<unknown> {
      const { path } = req;

      // ---- auth (Better Auth) ----
      if (path === "/api/auth/get-session") return session();
      if (path === "/api/auth/sign-in/email") {
        const res = await inner.request(req);
        if (isObj(res) && res.twoFactorRedirect) return { status: "mfa_required" };
        return { status: "ok", session: await session() };
      }
      if (path === "/api/auth/two-factor/verify-totp") {
        await inner.request(req);
        return session();
      }
      if (path.startsWith("/api/auth/")) {
        await inner.request(req);
        return { ok: true };
      }

      // ---- implemented catalog resources ----
      const m = RESOURCE_PATH.exec(path);
      if (m) {
        const [, venue, kindRaw, rid, action] = m;
        const kind = kindRaw as WireKind;
        const out = { ...req, path: wirePath(path) };

        if (req.method === "GET" && !rid) {
          const rawStatus = req.query?.status;
          const status = rawStatus === "active" || rawStatus === "archived" ? rawStatus : "all";
          const page = (await inner.request({ ...out, query: { ...req.query, status } })) as { items: Json[]; nextCursor: string | null };
          const archived = status === "all" && kind !== "maintenance" ? await archivedIds(venue, kind) : new Set<string>();
          const types = kind === "games" ? await stationTypes(venue) : undefined;
          return {
            items: page.items.map((w) => toUiItem(kind, w, status === "archived" || archived.has(String(w.id)) ? "archived" : "active", types)),
            nextCursor: page.nextCursor ?? null,
          };
        }
        if (req.method === "GET" && rid) {
          const w = (await inner.request(out)) as Json;
          const archived = kind === "maintenance" ? new Set<string>() : await archivedIds(venue, kind);
          return toUiItem(kind, w, archived.has(String(w.id)) ? "archived" : "active", kind === "games" ? await stationTypes(venue) : undefined);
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
          if (kind === "games") body = await expandGameBody(venue, req.body, body);
          if (req.method === "POST" && ACTIVE_KINDS.has(kind) && !("active" in body)) body = { ...body, active: true };
          if (req.method === "POST" && (kind === "games" || kind === "accessories") && !("pricingMode" in body)) body.pricingMode = "free";
          let w: Json;
          try {
            w = (await inner.request({ ...out, body })) as Json;
          } catch (e) {
            throw renameFieldErrors(kind, e);
          }
          return toUiItem(kind, w, "active", kind === "games" ? await stationTypes(venue) : undefined);
        }
      }

      return inner.request({ ...req, path: wirePath(path) });
    },
  };
}
