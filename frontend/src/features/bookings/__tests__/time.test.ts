import { describe, expect, it } from "vitest";
import { addDays, nextQuarterHour, isoToZonedDate, isoToZonedLocal, secondsUntil, zonedDateStartIso, zonedLocalToIso } from "../time";

describe("venue timezone helpers", () => {
  it("converts venue wall clock to UTC and back (Asia/Kolkata, +05:30)", () => {
    expect(zonedLocalToIso("2030-03-04T10:00", "Asia/Kolkata")).toBe("2030-03-04T04:30:00.000Z");
    expect(isoToZonedLocal("2030-03-04T04:30:00.000Z", "Asia/Kolkata")).toBe("2030-03-04T10:00");
  });
  it("handles a day boundary", () => {
    expect(isoToZonedDate("2030-03-03T20:00:00.000Z", "Asia/Kolkata")).toBe("2030-03-04");
    expect(zonedDateStartIso("2030-03-04", "Asia/Kolkata")).toBe("2030-03-03T18:30:00.000Z");
  });
  it("rejects malformed input", () => {
    expect(zonedLocalToIso("nope", "Asia/Kolkata")).toBeNull();
  });
  it("adds days across month ends", () => {
    expect(addDays("2030-02-28", 1)).toBe("2030-03-01");
    expect(addDays("2030-03-01", -1)).toBe("2030-02-28");
  });
  it("computes remaining seconds against a server clock and never goes negative", () => {
    expect(secondsUntil("2030-01-01T10:10:00Z", new Date("2030-01-01T10:00:00Z").getTime())).toBe(600);
    expect(secondsUntil("2030-01-01T10:10:00Z", new Date("2030-01-01T11:00:00Z").getTime())).toBe(0);
  });
});

describe("nextQuarterHour", () => {
  it("rounds up to the slot grid and keeps an exact boundary", () => {
    expect(nextQuarterHour(new Date("2030-01-07T10:01:00.000Z")).toISOString()).toBe("2030-01-07T10:15:00.000Z");
    expect(nextQuarterHour(new Date("2030-01-07T10:15:00.000Z")).toISOString()).toBe("2030-01-07T10:15:00.000Z");
    expect(nextQuarterHour(new Date("2030-01-07T10:59:59.999Z")).toISOString()).toBe("2030-01-07T11:00:00.000Z");
  });
});
