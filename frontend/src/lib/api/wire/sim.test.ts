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
