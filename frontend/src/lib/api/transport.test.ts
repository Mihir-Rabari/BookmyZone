import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./errors";
import { buildUrl, createHttpTransport } from "./transport";

const res = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body), { status, headers });

describe("http transport", () => {
  it("builds query strings and skips empty values", () => {
    expect(buildUrl("/x", { a: 1, b: "", c: undefined, d: "z" })).toBe("/x?a=1&d=z");
  });
  it("sends JSON, Idempotency-Key and same-origin credentials", async () => {
    const f = vi.fn().mockResolvedValue(res(200, { ok: true }));
    const t = createHttpTransport(f);
    await expect(t.request({ method: "POST", path: "/api/v1/x", body: { a: 1 }, idempotencyKey: "k1" })).resolves.toEqual({ ok: true });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("/api/v1/x");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers["Idempotency-Key"]).toBe("k1");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe('{"a":1}');
  });
  it("normalizes error responses", async () => {
    const f = vi.fn().mockResolvedValue(res(409, { code: "VERSION_CONFLICT", message: "m", correlationId: "c" }));
    await expect(createHttpTransport(f).request({ method: "GET", path: "/x" })).rejects.toMatchObject({ status: 409, code: "VERSION_CONFLICT", correlationId: "c" });
  });
  it("handles non-JSON error bodies and 204", async () => {
    const t = createHttpTransport(vi.fn().mockResolvedValueOnce(res(502, "<html>")).mockResolvedValueOnce(res(204)));
    await expect(t.request({ method: "GET", path: "/x" })).rejects.toBeInstanceOf(ApiError);
    await expect(t.request({ method: "GET", path: "/x" })).resolves.toBeUndefined();
  });
  it("maps network failures to NETWORK_ERROR", async () => {
    const t = createHttpTransport(vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(t.request({ method: "GET", path: "/x" })).rejects.toMatchObject({ code: "NETWORK_ERROR", status: 0 });
  });
});
