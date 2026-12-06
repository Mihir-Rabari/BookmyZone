import { describe, expect, it } from "vitest";
import type { Transport, TransportRequest } from "../transport";
import { createWireTransport } from "./index";

const VENUE = "11111111-2222-4333-8444-555555555555";
const T = "2030-01-01T00:00:00.000Z";

function recorder(respond: (r: TransportRequest) => unknown) {
  const calls: TransportRequest[] = [];
  const t: Transport = { async request(r) { calls.push(r); return respond(r); } };
  return { calls, wire: createWireTransport(t) };
}

describe("bundles and loyalty pools on the wire", () => {
  it("creates a bundle with the contract body", async () => {
    const { wire, calls } = recorder(() => ({ id: "b1", version: 1, name: "Duo", stationIds: ["a", "b"], playerCount: 4, ratePerHourMinor: 50000, halfHourPriceMinor: null, allowAccessory: true, createdAt: T, updatedAt: T }));
    const ui = (await wire.request({ method: "POST", path: `/api/v1/venues/${VENUE}/bundles`, body: { name: "Duo", stationIds: ["a", "b"], playerCount: 4, ratePerHourMinor: 50000, halfHourPriceMinor: null, allowAccessory: true } })) as Record<string, unknown>;
    expect(calls[0].path).toBe(`/api/v1/admin/venues/${VENUE}/bundles`);
    expect(calls[0].body).toEqual({ name: "Duo", stationIds: ["a", "b"], playerCount: 4, ratePerHourMinor: 50000, halfHourPriceMinor: null, allowAccessory: true, active: true });
    expect(ui).toMatchObject({ playerCount: 4, halfHourPriceMinor: null, status: "active" });
  });

  it("serves pools at loyalty/pools with their scope, and maps active to a flag", async () => {
    const pool = { id: "p1", version: 1, name: "Console", thresholdHours: 10, rewardHours: 1, repeatsPerMonth: null, expiryDays: 90, includedStationTypeIds: ["t"], excludedStationTypeIds: [], includedGameIds: [], excludedGameIds: ["g"], includedAccessoryIds: [], excludedAccessoryIds: [], minPlayers: 2, maxPlayers: null, priority: 150, active: false, createdAt: T, updatedAt: T };
    const { wire, calls } = recorder(() => ({ items: [pool], nextCursor: null }));
    const page = (await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/loyalty-pools` })) as { items: Record<string, unknown>[] };
    expect(calls[0].path).toBe(`/api/v1/admin/venues/${VENUE}/loyalty/pools`);
    expect(page.items[0]).toMatchObject({ active: false, status: "active", repeatsPerMonth: null, includedStationTypeIds: ["t"], excludedGameIds: ["g"], minPlayers: 2, maxPlayers: null, priority: 150 });
  });

  it("sends the whole scope on save, keeps null to clear the player maximum, and previews drafts without storing them", async () => {
    const { wire, calls } = recorder(() => ({ overlaps: [], blocking: false }));
    await wire.request({ method: "POST", path: `/api/v1/venues/${VENUE}/loyalty-pools/preview`, body: { id: "p1", name: "x", minPlayers: 2, maxPlayers: null, priority: 5, includedGameIds: ["g"] } });
    expect(calls[0].path).toBe(`/api/v1/admin/venues/${VENUE}/loyalty/pools/preview`);
    expect(calls[0].body).toEqual({ id: "p1", name: "x", minPlayers: 2, maxPlayers: null, priority: 5, includedGameIds: ["g"] });
  });
});

describe("games limited to stations under a type", () => {
  const ST = (id: string, t: string) => ({ id, version: 1, name: id, typeId: t, active: true, archivedAt: null, createdAt: T, updatedAt: T });
  const stations = [ST("a1", "A"), ST("a2", "A"), ST("b1", "B")];
  const respond = (extra: string[]) => (r: TransportRequest) =>
    r.path.endsWith("/stations") ? { items: stations, nextCursor: null } : { id: "g1", version: 1, name: "Kart", pricingMode: "addon", compatibleStationIds: extra, active: true, archivedAt: null, createdAt: T, updatedAt: T };

  it("sends only the picked stations of a type, and every station of a type with no pick", async () => {
    const { wire, calls } = recorder(respond(["a1", "b1"]));
    await wire.request({ method: "POST", path: `/api/v1/venues/${VENUE}/games`, body: { name: "Kart", pricingMode: "addon", compatibleStationTypeIds: ["A", "B"], compatibleStationIds: ["a1"] }, idempotencyKey: "k" });
    const post = calls.find((c) => c.method === "POST")!;
    expect((post.body as { compatibleStationIds: string[] }).compatibleStationIds.sort()).toEqual(["a1", "b1"]);
  });

  it("ignores a picked station whose type is not chosen", async () => {
    const { wire, calls } = recorder(respond(["a1", "a2"]));
    await wire.request({ method: "POST", path: `/api/v1/venues/${VENUE}/games`, body: { name: "Kart", pricingMode: "addon", compatibleStationTypeIds: ["A"], compatibleStationIds: ["b1"] }, idempotencyKey: "k" });
    const post = calls.find((c) => c.method === "POST")!;
    expect((post.body as { compatibleStationIds: string[] }).compatibleStationIds.sort()).toEqual(["a1", "a2"]);
  });

  it("reports the narrowed stations on read, and none when a whole type is covered", async () => {
    const narrow = recorder(respond(["a1", "b1"]));
    const one = (await narrow.wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/games/g1` })) as Record<string, unknown>;
    expect(one).toMatchObject({ compatibleStationTypeIds: ["A", "B"], compatibleStationIds: ["a1", "b1"] });
    const whole = recorder(respond(["a1", "a2"]));
    const all = (await whole.wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/games/g1` })) as Record<string, unknown>;
    expect(all).toMatchObject({ compatibleStationTypeIds: ["A"], compatibleStationIds: [] });
  });
});

import { attentionToUi, freeStationsToUi, emptyLookups } from "./bookings";
import { membershipToUi } from "./ops";

describe("wire mappers for the owner's round", () => {
  it("maps bundles of the free-search answer", () => {
    const ui = freeStationsToUi({ stations: [{ stationId: "s1", label: "PC 1", typeId: "t", maxPlayers: 1 }], bundles: [{ kind: "bundle", id: "b1", name: "Duo", stationIds: ["s1", "s2"], playerCount: 2 }], reason: null }) as { bundles: { id: string; playerCount: number }[]; stations: unknown[] };
    expect(ui.stations).toHaveLength(1);
    expect(ui.bundles).toMatchObject([{ id: "b1", name: "Duo", playerCount: 2 }]);
  });
  it("keeps the membership fields and treats autopay as off unless the server says so", () => {
    expect(membershipToUi({ id: "m", version: 1, customerId: "c", planVersionId: "p", planName: "Gold", state: "pending_payment", startsAt: "2030-01-01T00:00:00.000Z", endsAt: "2030-01-31T00:00:00.000Z", expiringToday: true })).toMatchObject({ status: "pending_payment", expiringToday: true, autopayEnabled: false, expiresAt: "2030-01-31T00:00:00.000Z" });
    expect(membershipToUi({ id: "m", state: "active", autopayEnabled: true })).toMatchObject({ autopayEnabled: true });
  });
  it("passes the new attention kinds and the membership id", () => {
    const w = { id: "a", version: 1, kind: "membership_upi_unconfirmed", state: "open", bookingId: null, membershipId: "m1", createdAt: "2030-01-01T00:00:00.000Z", reason: "" };
    expect(attentionToUi(w, undefined, emptyLookups(), "Asha")).toMatchObject({ kind: "membership_upi_unconfirmed", membershipId: "m1", customerName: "Asha" });
  });
});

import { bookingToUi, emptyLookups as lookupsOf } from "./bookings";
describe("booking accessories", () => {
  it("names every accessory on the booking, falling back to the single id", () => {
    const L = lookupsOf();
    L.accessories!.set("x1", "Steering wheel");
    L.accessories!.set("x2", "Headset");
    expect(bookingToUi({ id: "b", accessoryId: "x1", accessoryIds: ["x1", "x2"] }, L).accessoryNames).toEqual(["Steering wheel", "Headset"]);
    expect(bookingToUi({ id: "b", accessoryId: "x1" }, L).accessoryNames).toEqual(["Steering wheel"]);
    expect(bookingToUi({ id: "b", accessoryId: null, accessoryIds: [] }, L).accessoryNames).toEqual([]);
  });
});
