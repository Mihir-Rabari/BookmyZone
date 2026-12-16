import { describe, expect, it } from "vitest";
import { arrivalTimer, clock, endingSoonestKey, gapText, idleState, sessionTimer } from "../timers";

const T0 = new Date("2030-01-01T18:00:00Z").getTime();
const at = (min: number, sec = 0) => new Date(T0 + (min * 60 + sec) * 1000).toISOString();

describe("clock and gapText", () => {
  it("formats mm:ss and h:mm:ss", () => {
    expect(clock(75)).toBe("01:15");
    expect(clock(3725)).toBe("1:02:05");
    expect(clock(-5)).toBe("00:00");
  });
  it("formats gaps in whole minutes, rounded up", () => {
    expect(gapText(25 * 60)).toBe("25 min");
    expect(gapText(130 * 60)).toBe("2 h 10 m");
    expect(gapText(120 * 60)).toBe("2 h");
    expect(gapText(10)).toBe("1 min");
  });
});

describe("sessionTimer", () => {
  const started = at(-30);
  const ends = at(60);
  it("counts down to the booked end with the elapsed share", () => {
    const t = sessionTimer({ startedAt: started, endsAt: ends, nowMs: T0 });
    expect(t).toMatchObject({ remainingSec: 3600, display: "1:00:00", tone: "normal", overrun: false, percent: 33 });
  });
  it("turns amber in the last 10 minutes and red in the last 5", () => {
    expect(sessionTimer({ startedAt: started, endsAt: ends, nowMs: T0 + 50 * 60_000 + 1000 }).tone).toBe("amber");
    expect(sessionTimer({ startedAt: started, endsAt: ends, nowMs: T0 + 55 * 60_000 + 1000 }).tone).toBe("red");
  });
  it("counts up past the end, red, with no overtime wording", () => {
    const t = sessionTimer({ startedAt: started, endsAt: ends, nowMs: T0 + 63 * 60_000 + 12_000 });
    expect(t).toMatchObject({ overrun: true, tone: "red", display: "+03:12", percent: 100 });
  });
  it("shows an explicit Ended state with how long over, never before the booked end", () => {
    const at = (ms: number) => sessionTimer({ startedAt: started, endsAt: ends, nowMs: T0 + 60 * 60_000 + ms });
    expect(at(-1000)).toMatchObject({ ended: false, endedLabel: null });
    expect(at(10_000)).toMatchObject({ ended: true, endedLabel: "Ended, just now" });
    expect(at(4 * 60_000 + 20_000)).toMatchObject({ ended: true, endedLabel: "Ended, +4m over" });
    expect(at(25 * 60_000)).toMatchObject({ ended: true, endedLabel: "Ended, +25m over" });
  });
  it("falls back to the booked start when no actual start is known", () => {
    expect(sessionTimer({ startedAt: null, fallbackStartAt: at(0), endsAt: at(60), nowMs: T0 + 15 * 60_000 }).percent).toBe(25);
  });
});

describe("arrivalTimer", () => {
  it("counts down to the start", () => {
    expect(arrivalTimer({ startAt: at(10), nowMs: T0, graceMinutes: 10 })).toMatchObject({ kind: "starts_in", display: "10:00", tone: "amber" });
    expect(arrivalTimer({ startAt: at(60), nowMs: T0, graceMinutes: 10 })).toMatchObject({ kind: "starts_in", tone: "normal" });
  });
  it("counts up the lateness against the show-up grace", () => {
    expect(arrivalTimer({ startAt: at(-3), nowMs: T0, graceMinutes: 10 })).toMatchObject({ kind: "late", display: "03:00", graceLeftSec: 420, pastGrace: false, tone: "amber" });
    expect(arrivalTimer({ startAt: at(-12), nowMs: T0, graceMinutes: 10 })).toMatchObject({ kind: "late", pastGrace: true, tone: "red" });
  });
});

describe("idleState", () => {
  it("is simply free with nothing booked", () => expect(idleState({ nextStartAt: null, nowMs: T0 })).toMatchObject({ kind: "free", text: "Free now" }));
  it("shows how long the station is free for", () => expect(idleState({ nextStartAt: at(130), nowMs: T0 })).toMatchObject({ text: "Free for 2 h 10 m", tone: "normal" }));
  it("warns in amber when the gap is short", () => {
    expect(idleState({ nextStartAt: at(25), nowMs: T0 })).toMatchObject({ text: "Next booking in 25 min", tone: "amber" });
    expect(idleState({ nextStartAt: at(45), nowMs: T0 })).toMatchObject({ text: "Next booking in 45 min", tone: "normal" });
  });
  it("switches to a ticking starts-in inside 15 minutes", () => expect(idleState({ nextStartAt: at(9, 5), nowMs: T0 })).toMatchObject({ kind: "starts_in", text: "Starts in 09:05", tone: "amber" }));
});

describe("endingSoonestKey", () => {
  const st = (floorStatus: string, sessionEndsAt: string | null, cur: string | null, up: string | null) => ({
    floorStatus,
    sessionEndsAt,
    currentBooking: cur ? { currentStartAt: cur } : null,
    upcomingBooking: up ? { currentStartAt: up } : null,
  });
  it("orders running sessions by end, then arrivals, then idle by next booking, then free, then the rest", () => {
    const list = [
      { n: "offline", s: st("offline", null, null, null) },
      { n: "free", s: st("available", null, null, null) },
      { n: "idle-soon", s: st("available", null, null, at(20)) },
      { n: "late", s: st("booked", null, at(-2), null) },
      { n: "ends-later", s: st("live", at(50), at(-10), null) },
      { n: "overrun", s: st("live", at(-5), at(-60), null) },
    ];
    const sorted = list
      .sort((a, b) => {
        const x = endingSoonestKey(a.s);
        const y = endingSoonestKey(b.s);
        return x[0] - y[0] || x[1] - y[1];
      })
      .map((x) => x.n);
    expect(sorted).toEqual(["overrun", "ends-later", "late", "idle-soon", "free", "offline"]);
  });
});
