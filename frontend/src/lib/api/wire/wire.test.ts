import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { ApiError } from "../errors";
import { resourceSchemas, sessionSchema, loginResultSchema } from "../schemas";
import type { Transport, TransportRequest } from "../transport";
import { createWireTransport, toWireBody, WIRE_KINDS, type WireKind } from "./index";

type Op = { requestBody?: { content: { "application/json": { schema: object } } }; responses: Record<string, { content?: { "application/json": { schema: object } } }> };
const spec = JSON.parse(readFileSync(resolve(__dirname, "../../../../contracts/openapi.json"), "utf8")) as { paths: Record<string, Record<string, Op>> };
const ajv = addFormats(new Ajv({ strict: false, allErrors: true }));
const VENUE = "6f1c2a3e-1111-4222-8333-444455556666";
const ID = "11111111-2222-4333-8444-555555555555";
const T = "2026-01-02T03:04:05.000Z";
const op = (method: string, path: string): Op => {
  const o = spec.paths[`/api/v1/admin/venues/{venueId}/${path}`]?.[method];
  if (!o) throw new Error(`not in spec: ${method} ${path}`);
  return o;
};
const bodySchema = (method: string, path: string) => op(method, path).requestBody!.content["application/json"].schema;
const okSchema = (method: string, path: string) => {
  const r = op(method, path).responses;
  return (r["200"] ?? r["201"]).content!["application/json"].schema;
};
const valid = (schema: object, v: unknown) => {
  const fn = ajv.compile(schema);
  const ok = fn(v);
  return { ok, errors: fn.errors };
};

/** Fixtures shaped like the published DTOs. */
const WIRE: Record<WireKind, Record<string, unknown>> = {
  "station-types": { id: ID, version: 1, name: "Console lounge", description: "d", active: true, createdAt: T, updatedAt: T },
  stations: { id: ID, version: 1, label: "Console 1", typeId: ID, maxPlayers: 4, active: true, createdAt: T, updatedAt: T },
  games: { id: ID, version: 1, name: "Kart", pricingMode: "free", compatibleStationIds: [ID], active: true, createdAt: T, updatedAt: T },
  accessories: { id: ID, version: 1, name: "Wheel", pricingMode: "addon", totalQty: 3, compatibleStationIds: [], active: true, createdAt: T, updatedAt: T },
  assets: { id: ID, version: 1, name: "TV", categoryId: ID, condition: "good", serial: "S1", warrantyEnd: "2027-01-01", status: "in_service", createdAt: T, updatedAt: T },
  "asset-categories": { id: ID, version: 1, name: "Displays", active: true, createdAt: T, updatedAt: T },
  customers: { id: ID, version: 1, displayName: "Asha", phone: "+911234567890", email: "a@example.test", notes: "n", createdAt: T, updatedAt: T },
  maintenance: { id: ID, version: 1, reason: "Fan", stationId: ID, startAt: T, endAt: T, status: "scheduled", createdAt: T, updatedAt: T },
};
const UI_INPUT: Record<WireKind, Record<string, unknown>> = {
  "station-types": { name: "Lounge", description: "d" },
  stations: { name: "Console 1", stationTypeId: ID, capacity: 4, online: true },
  games: { name: "Kart", pricingMode: "free" },
  accessories: { name: "Wheel", stockTotal: 3, pricingMode: "addon" },
  assets: { name: "TV", categoryId: ID, serialNumber: "S1", condition: "good", warrantyUntil: "2027-01-01" },
  "asset-categories": { name: "Displays" },
  customers: { name: "Asha", phone: "+911234567890", email: "a@example.test", notes: null },
  maintenance: { name: "Fan", stationId: ID, startAt: T, endAt: T, note: "Fan" },
};

function recorder(respond: (r: TransportRequest) => unknown) {
  const calls: TransportRequest[] = [];
  const t: Transport = { async request(r) { calls.push(r); return respond(r); } };
  return { calls, wire: createWireTransport(t) };
}

describe("wire adapter against contracts/openapi.json", () => {
  it.each(WIRE_KINDS)("%s: fixture is a valid published response and maps to the UI schema", async (kind) => {
    expect(valid(okSchema("get", `${kind}/{id}`), WIRE[kind]).errors).toBeNull();
    const { wire, calls } = recorder((r) => (r.query?.status === "archived" ? { items: [], nextCursor: null } : r.path.endsWith("/stations") ? { items: [WIRE.stations], nextCursor: null } : WIRE[kind]));
    const ui = await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/${kind}/${ID}` });
    expect(calls.find((c) => c.path.includes(`/${kind}/${ID}`))!.path).toBe(`/api/v1/admin/venues/${VENUE}/${kind}/${ID}`);
    expect(resourceSchemas[kind].safeParse(ui).success, JSON.stringify(ui)).toBe(true);
  });

  it.each(WIRE_KINDS)("%s: create and update bodies satisfy the published request schema", (kind) => {
    const body = toWireBody(kind, UI_INPUT[kind]);
    const create = valid(bodySchema("post", kind), kind === "stations" || kind === "games" || kind === "accessories" || kind === "station-types" || kind === "asset-categories" ? { active: true, ...(kind === "games" || kind === "accessories" ? { pricingMode: "free" } : {}), ...body } : body);
    expect(create.errors).toBeNull();
    const patch = valid(bodySchema("patch", `${kind}/{id}`), { ...body, expectedVersion: 2 });
    expect(patch.errors).toBeNull();
  });

  it("list marks archived items from the status filter and returns a cursor page", async () => {
    const { wire } = recorder(() => ({ items: [WIRE.stations], nextCursor: "c2" }));
    const page = (await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/stations`, query: { status: "archived" } })) as { items: { status: string }[]; nextCursor: string };
    expect(page.items[0].status).toBe("archived");
    expect(page.nextCursor).toBe("c2");
  });

  it("game requests expand station types to station ids", async () => {
    const { wire, calls } = recorder((r) => (r.path.endsWith("/stations") ? { items: [WIRE.stations], nextCursor: null } : WIRE.games));
    await wire.request({ method: "POST", path: `/api/v1/venues/${VENUE}/games`, body: { name: "Kart", compatibleStationTypeIds: [ID] }, idempotencyKey: "k" });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ name: "Kart", compatibleStationIds: [ID], pricingMode: "free", active: true });
    expect(valid(bodySchema("post", "games"), post.body).errors).toBeNull();
    expect(post.idempotencyKey).toBe("k");
  });

  it("composes Better Auth session, /me and /venues into the UI session", async () => {
    const { wire } = recorder((r) => {
      if (r.path === "/api/auth/get-session") return { session: {}, user: { id: "u1", name: "Asha", email: "a@example.test" } };
      if (r.path.endsWith("/me")) return { userId: "u1", email: "a@example.test", mfaVerified: true, grants: [{ orgId: ID, venueId: null, role: "org_admin", permissions: [] }] };
      return { items: [{ id: VENUE, orgId: ID, name: "Zone", timezone: "Asia/Kolkata", currency: "INR" }], nextCursor: null };
    });
    const s = await wire.request({ method: "GET", path: "/api/auth/get-session" });
    expect(sessionSchema.parse(s)).toMatchObject({ user: { role: "owner" }, mfaVerified: true, venues: [{ id: VENUE }] });
  });

  it("maps twoFactorRedirect to mfa_required and a missing session to 401", async () => {
    const mfa = recorder(() => ({ twoFactorRedirect: true }));
    expect(loginResultSchema.parse(await mfa.wire.request({ method: "POST", path: "/api/auth/sign-in/email", body: {} }))).toEqual({ status: "mfa_required" });
    const none = recorder(() => null);
    await expect(none.wire.request({ method: "GET", path: "/api/auth/get-session" })).rejects.toBeInstanceOf(ApiError);
  });

  it("only adds the /admin prefix to other API paths", async () => {
    const { wire, calls } = recorder(() => ({ items: [], nextCursor: null }));
    await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/audit`, query: { limit: 10 } });
    expect(calls[0].path).toBe(`/api/v1/admin/venues/${VENUE}/audit`);
  });

  it("renames wire field error paths back to UI field names", async () => {
    const { wire } = recorder(() => {
      throw new ApiError({ status: 400, code: "INVALID_INPUT", message: "bad", fieldErrors: { displayName: ["required"], phone: ["bad"] } });
    });
    const err = await wire.request({ method: "POST", path: `/api/v1/venues/${VENUE}/customers`, body: { name: "" }, idempotencyKey: "k" }).catch((e) => e);
    expect((err as ApiError).fieldErrors).toEqual({ name: ["required"], phone: ["bad"] });
  });
});
