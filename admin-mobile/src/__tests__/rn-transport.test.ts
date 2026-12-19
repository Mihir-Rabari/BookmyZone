import { describe, expect, it, vi } from "vitest";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));

vi.mock("expo-crypto", () => ({
  randomUUID: vi.fn(() => "00000000-0000-4000-8000-000000000001"),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
}));

import { SecureCookieJar, type CookieStorage } from "@/lib/api/cookie-jar";
import { ApiError } from "@/lib/api/errors";
import { withStepUp } from "@/lib/api/index";
import { createRnHttpTransport, type Transport } from "@/lib/api/transport";
import { setStepUpHandler } from "@/lib/auth/step-up";

function memoryStorage(): CookieStorage {
  const store = new Map<string, string>();
  return {
    getItem: async (k) => store.get(k) ?? null,
    setItem: async (k, v) => {
      store.set(k, v);
    },
    deleteItem: async (k) => {
      store.delete(k);
    },
  };
}

describe("rn http transport", () => {
  it("omits Origin/Cookie on native sign-in, sends them on admin mutations, and omits Origin on GET", async () => {
    const jar = new SecureCookieJar(memoryStorage());
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "set-cookie": "bmz.session_token=sess123; Path=/; HttpOnly",
          },
        });
      }
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const t = createRnHttpTransport({
      getBaseUrl: () => "http://10.0.2.2:3001/",
      getAppOrigin: () => "http://localhost:3000",
      isWeb: false,
      cookieJar: jar,
      fetchImpl: fetchImpl as typeof fetch,
    });

    await t.request({
      method: "POST",
      path: "/api/auth/sign-in/email",
      body: { email: "admin@bookmyzone.test", password: "secret" },
      idempotencyKey: "idem-1",
    });

    const firstHeaders = calls[0]!.init?.headers as Record<string, string>;
    expect(calls[0]!.url).toBe("http://10.0.2.2:3001/api/auth/sign-in/email");
    expect(firstHeaders.Origin).toBeUndefined();
    expect(firstHeaders.Cookie).toBeUndefined();
    expect(firstHeaders["Idempotency-Key"]).toBe("idem-1");
    expect(calls[0]!.init?.credentials).toBe("omit");

    await t.request({
      method: "GET",
      path: "/api/v1/admin/venues/v1/live-floor",
      query: { foo: "bar baz", empty: "" },
    });

    const secondHeaders = calls[1]!.init?.headers as Record<string, string>;
    expect(calls[1]!.url).toBe("http://10.0.2.2:3001/api/v1/admin/venues/v1/live-floor?foo=bar%20baz");
    expect(secondHeaders.Origin).toBeUndefined();
    expect(secondHeaders.Cookie).toBe("bmz.session_token=sess123");

    await t.request({
      method: "POST",
      path: "/api/v1/admin/venues/v1/bookings",
      body: {},
    });

    const thirdHeaders = calls[2]!.init?.headers as Record<string, string>;
    expect(thirdHeaders.Origin).toBe("http://localhost:3000");
    expect(thirdHeaders.Cookie).toBe("bmz.session_token=sess123");
  });

  it("normalizes error envelopes into ApiError and captures Set-Cookie on failure", async () => {
    const jar = new SecureCookieJar(memoryStorage());
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: "DUPLICATE_UTR",
          message: "UTR already used",
          correlationId: "cid-42",
        }),
        {
          status: 409,
          headers: {
            "content-type": "application/json",
            "set-cookie": "bmz.flag=1; Path=/",
          },
        },
      ),
    );

    const t = createRnHttpTransport({
      getBaseUrl: () => "http://localhost:3001",
      getAppOrigin: () => "http://localhost:3000",
      isWeb: false,
      cookieJar: jar,
      fetchImpl: fetchImpl as typeof fetch,
    });

    await expect(t.request({ method: "POST", path: "/api/v1/admin/x", body: {} })).rejects.toMatchObject({
      status: 409,
      code: "DUPLICATE_UTR",
      correlationId: "cid-42",
    });
    expect(jar.getCookieHeader()).toBe("bmz.flag=1");
  });

  it("retries once when step-up handler returns true", async () => {
    let attempts = 0;
    const inner: Transport = {
      request: async () => {
        attempts++;
        if (attempts === 1) {
          throw new ApiError({
            status: 401,
            code: "MFA_REQUIRED",
            message: "Step up required",
            details: { reason: "step_up_required" },
          });
        }
        return { ok: true };
      },
    };
    const unregister = setStepUpHandler(async () => true);
    try {
      const wrapped = withStepUp(inner);
      const res = await wrapped.request({ method: "POST", path: "/api/v1/admin/refund" });
      expect(res).toEqual({ ok: true });
      expect(attempts).toBe(2);
    } finally {
      unregister();
    }
  });
});
