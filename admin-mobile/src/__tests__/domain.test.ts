import { describe, expect, it } from "vitest";
import { composeSession, createWireTransport } from "@/lib/api/wire";
import type { Transport, TransportRequest } from "@/lib/api/transport";
import { addDays, isoToZonedLocal, zonedLocalToIso } from "@/features/bookings/time";
import { arrivalTimer, idleState, sessionTimer } from "@/features/live-floor/timers";
import { formatDuration, formatMoney } from "@/lib/formatting";

describe("domain & wire parity", () => {
  it("formats money cleanly without float errors", () => {
    expect(formatMoney({ amountMinor: "125050", currency: "INR" })).toContain("1,250.50");
    expect(formatMoney({ amountMinor: "-5000", currency: "INR" })).toMatch(/^-/);
    expect(formatMoney({ amountMinor: "0", currency: "INR" })).toContain("0.00");
    expect(formatDuration(90)).toBe("1 h 30 min");
  });

  it("computes session, arrival, and idle timer states", () => {
    const now = Date.parse("2026-12-19T10:00:00Z");
    const running = sessionTimer({
      startedAt: "2026-12-19T09:00:00Z",
      endsAt: "2026-12-19T10:04:00Z",
      nowMs: now,
    });
    expect(running.tone).toBe("red");
    expect(running.overrun).toBe(false);
    expect(running.display).toBe("04:00");

    const over = sessionTimer({
      startedAt: "2026-12-19T09:00:00Z",
      endsAt: "2026-12-19T09:58:00Z",
      nowMs: now,
    });
    expect(over.overrun).toBe(true);
    expect(over.display).toBe("+02:00");

    const late = arrivalTimer({
      startAt: "2026-12-19T09:48:00Z",
      nowMs: now,
      graceMinutes: 10,
    });
    expect(late.kind).toBe("late");
    if (late.kind === "late") {
      expect(late.pastGrace).toBe(true);
      expect(late.tone).toBe("red");
    }

    const free = idleState({ nextStartAt: null, nowMs: now });
    expect(free.text).toBe("Free now");
  });

  it("converts venue timezone wall-clock dates round-trip", () => {
    const iso = "2026-12-19T08:30:00.000Z";
    const local = isoToZonedLocal(iso, "Asia/Kolkata");
    expect(local).toBe("2026-12-19T14:00");
    expect(zonedLocalToIso(local, "Asia/Kolkata")).toBe(iso);
    expect(addDays("2026-12-19", 1)).toBe("2026-12-20");
  });

  it("rewrites /api/v1/venues/:v/live-floor to /api/v1/admin/venues/:v/live-floor and composes session", async () => {
    const seen: TransportRequest[] = [];
    const inner: Transport = {
      async request(req) {
        seen.push(req);
        if (req.path.endsWith("/live-floor")) {
          return { at: "2026-12-19T10:00:00Z", showupGraceMinutes: 10, stations: [], attention: [] };
        }
        return { items: [], nextCursor: null };
      },
    };
    const wire = createWireTransport(inner);
    const floor = (await wire.request({ method: "GET", path: "/api/v1/venues/v-1/live-floor" })) as {
      at: string;
      stations: unknown[];
    };
    expect(seen[0]!.path).toBe("/api/v1/admin/venues/v-1/live-floor");
    expect(floor.at).toBe("2026-12-19T10:00:00Z");

    const session = composeSession(
      { user: { id: "u-1", name: "Owner" } },
      {
        userId: "u-1",
        email: "owner@bookmyzone.test",
        mfaVerified: true,
        mustChangePassword: false,
        grants: [{ orgId: "o-1", venueId: "v-1", role: "org_admin" }],
      },
      { items: [{ id: "v-1", name: "Main Arena", timezone: "Asia/Kolkata", currency: "INR" }] },
    );
    expect(session.user.role).toBe("owner");
    expect(session.venues[0]?.name).toBe("Main Arena");
  });
});
