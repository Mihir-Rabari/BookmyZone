import { describe, expect, it, vi } from "vitest";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
}));

import {
  SecureCookieJar,
  parseSetCookieHeader,
  splitSetCookieHeader,
  type CookieStorage,
} from "@/lib/api/cookie-jar";

function memoryStorage(): CookieStorage & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: async (k) => store.get(k) ?? null,
    setItem: async (k, v) => {
      store.set(k, v);
    },
    deleteItem: async (k) => {
      store.delete(k);
    },
  };
}

describe("cookie-jar", () => {
  it("splits combined Set-Cookie headers without breaking on Expires commas", () => {
    const raw =
      "bmz.session_token=abc123; Path=/; Expires=Thu, 31 Dec 2099 23:59:59 GMT; HttpOnly, bmz.two_factor=xyz; Path=/; Max-Age=600";
    const parts = splitSetCookieHeader(raw);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toContain("bmz.session_token=abc123");
    expect(parts[1]).toContain("bmz.two_factor=xyz");
  });

  it("marks cookies expired on Max-Age=0, empty value, or past Expires", () => {
    const now = Date.parse("2026-12-19T00:00:00Z");
    const parsed = parseSetCookieHeader(
      "a=1; Max-Age=0, b=; Path=/, c=3; Expires=Thu, 01 Jan 1970 00:00:00 GMT, d=4; Max-Age=3600",
      now,
    );
    expect(parsed).toEqual([
      { name: "a", value: "1", expired: true },
      { name: "b", value: "", expired: true },
      { name: "c", value: "3", expired: true },
      { name: "d", value: "4", expired: false },
    ]);
  });

  it("persists cookies, rotates values, and clears expired entries", async () => {
    const storage = memoryStorage();
    const jar = new SecureCookieJar(storage);
    await jar.load();

    await jar.applySetCookieString(
      "bmz.session_token=tok1; Path=/; HttpOnly, bmz.temp=t1; Path=/",
    );
    expect(jar.getCookieHeader()).toBe("bmz.session_token=tok1; bmz.temp=t1");
    expect(storage.store.get("bmz_session_cookies")).toBeTruthy();

    // Rotate session token and expire temp cookie
    await jar.applySetCookieString(
      "bmz.session_token=tok2; Path=/, bmz.temp=; Max-Age=0",
    );
    expect(jar.getCookieHeader()).toBe("bmz.session_token=tok2");

    // Rehydrate into a fresh jar instance
    const jar2 = new SecureCookieJar(storage);
    await jar2.load();
    expect(jar2.getCookieHeader()).toBe("bmz.session_token=tok2");

    await jar2.clear();
    expect(jar2.getCookieHeader()).toBeUndefined();
    expect(storage.store.size).toBe(0);
  });
});
