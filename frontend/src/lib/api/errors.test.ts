import { describe, expect, it } from "vitest";
import { describeError, retryDelayMs, shouldRetryRead } from "./error-messages";
import { ApiError, networkError, normalizeError } from "./errors";

const headers = (h: Record<string, string>) => ({ get: (k: string) => h[k.toLowerCase()] ?? null });

describe("normalizeError", () => {
  it("maps the documented envelope", () => {
    const e = normalizeError(422, { code: "SHIFT_PARTIAL_ONLY", message: "Only partial", fieldErrors: { startAt: ["bad"] }, correlationId: "c-1", details: { x: 1 } });
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 422, code: "SHIFT_PARTIAL_ONLY", message: "Only partial", correlationId: "c-1", fieldErrors: { startAt: ["bad"] } });
  });
  it("falls back to default codes for non-envelope bodies", () => {
    expect(normalizeError(403, undefined).code).toBe("FORBIDDEN");
    expect(normalizeError(401, "oops").code).toBe("AUTH_REQUIRED");
    expect(normalizeError(500, null).code).toBe("UNKNOWN_ERROR");
  });
  it("normalizes string field errors to arrays and drops junk", () => {
    expect(normalizeError(400, { fieldErrors: { a: "x", b: ["y", 3], c: 5 } }).fieldErrors).toEqual({ a: ["x"], b: ["y"] });
  });
  it("reads correlation id and Retry-After from headers", () => {
    const e = normalizeError(429, {}, headers({ "x-correlation-id": "h-1", "retry-after": "7" }));
    expect(e.correlationId).toBe("h-1");
    expect(e.retryAfterSeconds).toBe(7);
  });
  it("marks 401 as auth", () => {
    expect(normalizeError(401, {}).isAuth).toBe(true);
    expect(normalizeError(409, {}).isAuth).toBe(false);
  });
});

describe("error presentation", () => {
  it("gives actionable text for catalog codes and flags retryability", () => {
    const conflict = describeError(normalizeError(409, { code: "STATION_CONFLICT" }));
    expect(conflict.title).toBe("Station no longer free");
    expect(conflict.retryable).toBe(true);
    expect(describeError(normalizeError(422, { code: "REFUND_LIMIT" })).retryable).toBe(false);
    expect(describeError(normalizeError(429, { code: "RATE_LIMITED" })).retryable).toBe(true);
    expect(describeError(networkError()).retryable).toBe(true);
  });
  it("handles unknown codes and non-API errors without leaking details", () => {
    const info = describeError(normalizeError(500, { code: "WEIRD", message: "secret stack" }));
    expect(info.message).not.toContain("secret");
    expect(describeError(new Error("boom")).title).toBe("Something went wrong");
  });
  it("only retries safe transient read failures, bounded", () => {
    expect(shouldRetryRead(0, normalizeError(503, {}))).toBe(true);
    expect(shouldRetryRead(0, normalizeError(429, {}))).toBe(true);
    expect(shouldRetryRead(0, networkError())).toBe(true);
    expect(shouldRetryRead(0, normalizeError(404, {}))).toBe(false);
    expect(shouldRetryRead(0, normalizeError(409, {}))).toBe(false);
    expect(shouldRetryRead(2, normalizeError(503, {}))).toBe(false);
  });
  it("honors Retry-After for backoff", () => {
    expect(retryDelayMs(0, normalizeError(429, {}, headers({ "retry-after": "5" })))).toBe(5000);
    expect(retryDelayMs(3, normalizeError(503, {}))).toBe(8000);
  });
  it("maps the published fieldErrors array form to a path keyed map", () => {
    const e = normalizeError(400, {
      code: "INVALID_INPUT",
      message: "bad",
      correlationId: "c1",
      fieldErrors: [
        { path: "label", message: "required" },
        { path: "label", message: "too short" },
        { path: "maxPlayers", message: "must be a positive integer" },
      ],
    });
    expect(e.fieldErrors).toEqual({ label: ["required", "too short"], maxPlayers: ["must be a positive integer"] });
  });
});
