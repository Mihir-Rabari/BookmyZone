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

  it("serves pools at loyalty/pools and maps active to status", async () => {
    const pool = { id: "p1", version: 1, name: "Console", thresholdHours: 10, rewardHours: 1, repeatsPerMonth: null, excludedStationTypeIds: ["t"], excludedAccessoryIds: [], active: false, createdAt: T, updatedAt: T };
    const { wire, calls } = recorder(() => ({ items: [pool], nextCursor: null }));
    const page = (await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/loyalty-pools`, query: { status: "archived" } })) as { items: Record<string, unknown>[] };
    expect(calls[0].path).toBe(`/api/v1/admin/venues/${VENUE}/loyalty/pools`);
    expect(page.items[0]).toMatchObject({ status: "archived", repeatsPerMonth: null, excludedStationTypeIds: ["t"] });
  });

  it("sends a null loyalty pool to clear it on a game", async () => {
    const { wire, calls } = recorder((r) => (r.path.endsWith("/stations") ? { items: [], nextCursor: null } : { id: "g", version: 2, name: "K", pricingMode: "addon", compatibleStationIds: [], createdAt: T, updatedAt: T }));
    await wire.request({ method: "PATCH", path: `/api/v1/venues/${VENUE}/games/g`, body: { name: "K", pricingMode: "addon", loyaltyPoolId: null, expectedVersion: 1 } });
    expect(calls.find((c) => c.method === "PATCH")!.body).toMatchObject({ loyaltyPoolId: null, pricingMode: "addon" });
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
