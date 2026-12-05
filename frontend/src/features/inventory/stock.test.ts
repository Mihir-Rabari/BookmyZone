import { describe, expect, it } from "vitest";
import type { Accessory, Asset, Booking, MaintenanceRecord } from "@/lib/api/schemas";
import { maintenanceConflicts } from "@/features/maintenance/conflicts";
import { computeStock } from "./stock";

const t = (h: number) => new Date(Date.UTC(2026, 0, 1, h)).toISOString();
const acc = { id: "a1", name: "Wheel", stockTotal: 3 } as Accessory;
const booking = (id: string, accessoryId: string | null, s: number, e: number, state = "confirmed", stationId = "st-1") =>
  ({ id, accessoryId, currentStartAt: t(s), currentEndAt: t(e), state, stationId, customerName: id }) as unknown as Booking;

describe("inventory stock", () => {
  it("allocates accessories by overlapping active bookings and reduces assets by maintenance", () => {
    const rows = computeStock({
      from: t(10),
      to: t(12),
      accessories: [acc],
      categories: [{ id: "c1", name: "Consoles" }],
      assets: [{ id: "as1", categoryId: "c1" }, { id: "as2", categoryId: "c1" }] as Asset[],
      bookings: [booking("b1", "a1", 9, 11), booking("b2", "a1", 12, 13), booking("b3", "a1", 10, 11, "cancelled"), booking("b4", null, 10, 11)],
      maintenance: [{ assetId: "as1", status: "active", startAt: t(11), endAt: t(14) }] as MaintenanceRecord[],
    });
    expect(rows[0]).toMatchObject({ total: 3, allocated: 1, maintenance: null, available: 2 });
    expect(rows[1]).toMatchObject({ total: 2, allocated: null, maintenance: 1, available: 1 });
  });
  it("finds booking conflicts for a maintenance interval", () => {
    const bs = [booking("b1", null, 10, 11), booking("b2", null, 11, 12), booking("b3", null, 10, 12, "confirmed", "st-2")];
    expect(maintenanceConflicts("st-1", t(11), t(13), bs).map((b) => b.id)).toEqual(["b2"]);
    expect(maintenanceConflicts("st-1", t(13), t(11), bs)).toEqual([]);
  });
});
