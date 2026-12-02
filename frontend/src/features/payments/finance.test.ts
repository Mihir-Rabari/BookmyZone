import { describe, expect, it } from "vitest";
import { redactText } from "../audit/redact";
import { nextRefundPollDelay, REFUND_MAX_POLLS } from "../refunds/polling";
import { safeDownloadPath } from "../reports/export-url";
import { addDays, buildChartModel, daysBetween, humanize, summaryEntries, validateRange } from "../reports/report-model";
import { minorToMajorInput, parseMajorToMinor, parseMajorToMinorAllowZero, subtractMoney } from "./lib";

describe("money parsing without floats", () => {
  it("converts major units to exact minor units", () => {
    expect(parseMajorToMinor("1250")).toBe("125000");
    expect(parseMajorToMinor("1,250.5")).toBe("125050");
    expect(parseMajorToMinor("0.07")).toBe("7");
    expect(parseMajorToMinor("9007199254740993.01")).toBeNull(); // over 12 digits
    expect(parseMajorToMinor("123456789012.99")).toBe("12345678901299");
  });
  it("rejects invalid, zero and negative input", () => {
    for (const v of ["", "abc", "0", "0.00", "-5", "1.234", "1e3", " "]) expect(parseMajorToMinor(v)).toBeNull();
  });
  it("allows zero only where counted cash may be zero", () => {
    expect(parseMajorToMinorAllowZero("0")).toBe("0");
    expect(parseMajorToMinorAllowZero("0.00")).toBe("0");
    expect(parseMajorToMinorAllowZero("-1")).toBeNull();
  });
  it("subtracts and formats exactly", () => {
    const d = subtractMoney({ amountMinor: "10", currency: "INR" }, { amountMinor: "30", currency: "INR" });
    expect(d.amountMinor).toBe("-20");
    expect(minorToMajorInput({ amountMinor: "125050", currency: "INR" })).toBe("1250.50");
  });
});

describe("audit redaction", () => {
  it("masks emails, phone numbers and long tokens", () => {
    const out = redactText("Customer a.b@example.com phone +91 98765 43210 token sk_live_1234567890abcdefghijkl done");
    expect(out).not.toMatch(/example\.com|98765|sk_live/);
    expect(out).toContain("done");
  });
  it("leaves ordinary reasons alone", () => {
    expect(redactText("Cash short by 50 after shift")).toBe("Cash short by 50 after shift");
  });
});

describe("export download safety", () => {
  it("accepts only same-origin API paths", () => {
    expect(safeDownloadPath("/api/v1/venues/v-1/exports/e1/download")).toBe("/api/v1/venues/v-1/exports/e1/download");
    for (const bad of ["https://evil.test/x", "//evil.test/x", "javascript:alert(1)", "/api/v1/../admin", "/other/path", "", null, undefined, "/api/v1/a b"]) {
      expect(safeDownloadPath(bad)).toBeNull();
    }
  });
});

describe("refund polling bound", () => {
  it("polls only while in flight and stops after the maximum", () => {
    expect(nextRefundPollDelay(false, 0)).toBe(false);
    expect(nextRefundPollDelay(true, 0)).toBeGreaterThan(0);
    expect(nextRefundPollDelay(true, REFUND_MAX_POLLS)).toBe(false);
  });
});

describe("report model", () => {
  it("splits money and count series and picks the x axis", () => {
    const m = buildChartModel([{ date: "2025-01-01", revenueMinor: 1000, bookings: 2 }]);
    expect(m.xKey).toBe("date");
    expect(m.moneySeries).toEqual([{ key: "revenueMinor", label: "Revenue" }]);
    expect(m.countSeries).toEqual([{ key: "bookings", label: "Bookings" }]);
  });
  it("handles empty series", () => {
    expect(buildChartModel([]).data).toEqual([]);
  });
  it("formats summary values", () => {
    const rows = summaryEntries({ totalRevenue: { amountMinor: "123456", currency: "INR" }, bookings: 1200, label: "x" });
    expect(rows[0].value).toMatch(/1,234\.56/);
    expect(rows[1].value).toBe("1,200");
    expect(humanize("peak_hours")).toBe("Peak hours");
  });
  it("validates ranges", () => {
    expect(validateRange("2025-01-02", "2025-01-01")).toMatch(/before/);
    expect(validateRange("2025-01-01", "2026-06-01")).toMatch(/at most/);
    expect(validateRange("2025-01-01", "2025-01-07")).toBeNull();
    expect(daysBetween("2025-01-01", "2025-01-07")).toBe(7);
    expect(addDays("2025-03-01", -1)).toBe("2025-02-28");
  });
});
