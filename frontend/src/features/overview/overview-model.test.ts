import { describe, expect, it } from "vitest";
import type { AttentionCase, LiveFloor } from "@/lib/api/schemas";
import { chipState, revenueByMethod, topAttention } from "./overview-model";

const base = { stationId: "s", stationName: "PC 1", stationTypeName: "Gaming PC", attention: false, currentBooking: null, upcomingBooking: null, sessionStartedAt: null, serverNow: "2026-01-01T10:00:00Z", billTotal: null };
const st = (p: Partial<LiveFloor["stations"][number]>) => ({ ...base, floorStatus: "available", sessionEndsAt: null, ...p }) as LiveFloor["stations"][number];
const now = new Date("2026-01-01T10:00:00Z").getTime();
const ends = (sec: number) => new Date(now + sec * 1000).toISOString();

describe("chipState", () => {
  it("maps the colour language", () => {
    expect(chipState(st({ floorStatus: "live", sessionEndsAt: ends(3600) }), now).kind).toBe("live");
    expect(chipState(st({ floorStatus: "live", sessionEndsAt: ends(8 * 60) }), now).kind).toBe("ending");
    expect(chipState(st({ floorStatus: "live", sessionEndsAt: ends(3 * 60) }), now).kind).toBe("over");
    const over = chipState(st({ floorStatus: "live", sessionEndsAt: ends(-75) }), now);
    expect(over).toMatchObject({ kind: "over", label: "Overrun", detail: "+01:15" });
    expect(chipState(st({ floorStatus: "offline" }), now).kind).toBe("offline");
    expect(chipState(st({}), now).kind).toBe("free");
    expect(chipState(st({ floorStatus: "booked" }), now).kind).toBe("booked");
  });
  it("shows the remaining time", () => {
    expect(chipState(st({ floorStatus: "live", sessionEndsAt: ends(725) }), now).detail).toBe("12:05");
  });
});

describe("revenueByMethod", () => {
  const m = (n: number) => ({ amountMinor: String(n), currency: "INR" });
  it("reads cash, upi and online when present", () => {
    const r = revenueByMethod({ totalRevenue: m(900), collected_cash: m(300), collected_upi: m(500), collected_online: m(100) });
    expect(r.map((x) => x.method)).toEqual(["cash", "upi", "online"]);
  });
  it("returns nothing when the server gives no split", () => {
    expect(revenueByMethod({ totalRevenue: m(900), bookings: 3 })).toEqual([]);
    expect(revenueByMethod(undefined)).toEqual([]);
  });
});

describe("topAttention", () => {
  it("keeps the three oldest", () => {
    const c = (id: string, at: string) => ({ id, openedAt: at }) as AttentionCase;
    const out = topAttention([c("b", "2026-01-02T00:00:00Z"), c("a", "2026-01-01T00:00:00Z"), c("d", "2026-01-04T00:00:00Z"), c("c", "2026-01-03T00:00:00Z")]);
    expect(out.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
});
