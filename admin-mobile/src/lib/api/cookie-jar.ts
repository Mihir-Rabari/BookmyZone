import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

export interface ParsedCookie {
  name: string;
  value: string;
  expired: boolean;
}

export interface CookieStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

const STORAGE_KEY = "bmz_session_cookies";

/**
 * Split a combined Set-Cookie header into individual cookie strings without
 * breaking on commas inside `Expires=Thu, 01 Jan 1970 00:00:00 GMT`.
 */
export function splitSetCookieHeader(header: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inExpires = false;

  for (let i = 0; i < header.length; i++) {
    const ch = header[i];
    if (ch === ",") {
      if (inExpires) {
        inExpires = false;
        continue;
      }
      // Look ahead: a new cookie starts with `<token>=` before the next `;` or `,`.
      const rest = header.slice(i + 1);
      const nextEq = rest.indexOf("=");
      const nextSemi = rest.indexOf(";");
      const nextComma = rest.indexOf(",");
      const candidateEnd = Math.min(
        nextSemi === -1 ? rest.length : nextSemi,
        nextComma === -1 ? rest.length : nextComma,
      );
      if (nextEq !== -1 && nextEq < candidateEnd) {
        const namePart = rest.slice(0, nextEq).trim();
        if (/^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(namePart)) {
          parts.push(header.slice(start, i).trim());
          start = i + 1;
          continue;
        }
      }
    } else if (ch === ";") {
      // Detect `expires=` attribute whose HTTP-date contains one comma after weekday.
      const tail = header.slice(i + 1).trimStart();
      inExpires = /^expires\s*=/i.test(tail);
    }
  }
  const last = header.slice(start).trim();
  if (last) parts.push(last);
  return parts.filter(Boolean);
}

/**
 * Parse one or more Set-Cookie values into cookie entries, marking deleted/expired cookies.
 */
export function parseSetCookieHeader(raw: string, nowMs: number = Date.now()): ParsedCookie[] {
  if (!raw || !raw.trim()) return [];
  const results: ParsedCookie[] = [];

  for (const cookieStr of splitSetCookieHeader(raw)) {
    const segments = cookieStr.split(";").map((s) => s.trim()).filter(Boolean);
    if (segments.length === 0) continue;
    const first = segments[0];
    const eq = first.indexOf("=");
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1);
    if (!name) continue;

    let expired = value === "";
    for (let i = 1; i < segments.length; i++) {
      const attr = segments[i];
      const aeq = attr.indexOf("=");
      const attrName = (aeq === -1 ? attr : attr.slice(0, aeq)).trim().toLowerCase();
      const attrVal = aeq === -1 ? "" : attr.slice(aeq + 1).trim();
      if (attrName === "max-age") {
        const maxAge = Number(attrVal);
        if (Number.isFinite(maxAge) && maxAge <= 0) expired = true;
      } else if (attrName === "expires") {
        const ts = Date.parse(attrVal);
        if (!Number.isNaN(ts) && ts <= nowMs) expired = true;
      }
    }

    results.push({ name, value, expired });
  }

  return results;
}

const defaultStorage: CookieStorage = {
  async getItem(key) {
    if (Platform.OS === "web") return null;
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      return null;
    }
  },
  async setItem(key, value) {
    if (Platform.OS === "web") return;
    try {
      await SecureStore.setItemAsync(key, value);
    } catch {
      // Ignore storage write errors in non-native environments.
    }
  },
  async deleteItem(key) {
    if (Platform.OS === "web") return;
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      // Ignore storage delete errors in non-native environments.
    }
  },
};

export interface HeaderLike {
  get(name: string): string | null;
  getSetCookie?: () => string[];
}

/**
 * Encrypted cookie jar backed by expo-secure-store (with in-memory cache).
 */
export class SecureCookieJar {
  private readonly cookies = new Map<string, string>();
  private readonly listeners = new Set<(cookieHeader: string | undefined) => void>();
  private hydrated = false;
  private loadingPromise: Promise<void> | null = null;

  constructor(private readonly storage: CookieStorage = defaultStorage) {}

  subscribe(listener: (cookieHeader: string | undefined) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const header = this.getCookieHeader();
    for (const listener of this.listeners) {
      listener(header);
    }
  }

  async load(): Promise<void> {
    if (this.hydrated) return;
    if (!this.loadingPromise) {
      this.loadingPromise = (async () => {
        const raw = await this.storage.getItem(STORAGE_KEY);
        if (raw) {
          try {
            const obj = JSON.parse(raw) as Record<string, unknown>;
            this.cookies.clear();
            for (const [k, v] of Object.entries(obj)) {
              if (typeof v === "string" && v !== "") this.cookies.set(k, v);
            }
          } catch {
            // Reset corrupt persisted cookie payload.
            this.cookies.clear();
          }
        }
        this.hydrated = true;
      })().finally(() => {
        this.loadingPromise = null;
      });
    }
    return this.loadingPromise;
  }

  getCookieHeader(): string | undefined {
    if (this.cookies.size === 0) return undefined;
    return Array.from(this.cookies.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }

  async applySetCookieString(raw: string, nowMs?: number): Promise<void> {
    await this.applyEntries(parseSetCookieHeader(raw, nowMs));
  }

  async applyResponseHeaders(headers: HeaderLike, nowMs?: number): Promise<void> {
    const entries: ParsedCookie[] = [];
    if (typeof headers.getSetCookie === "function") {
      const list = headers.getSetCookie();
      for (const item of list) {
        entries.push(...parseSetCookieHeader(item, nowMs));
      }
    }
    if (entries.length === 0) {
      const combined = headers.get("set-cookie");
      if (combined) entries.push(...parseSetCookieHeader(combined, nowMs));
    }
    if (entries.length > 0) await this.applyEntries(entries);
  }

  private async applyEntries(entries: ParsedCookie[]): Promise<void> {
    let changed = false;
    for (const c of entries) {
      if (c.expired) {
        if (this.cookies.delete(c.name)) changed = true;
      } else if (this.cookies.get(c.name) !== c.value) {
        this.cookies.set(c.name, c.value);
        changed = true;
      }
    }
    if (changed) {
      await this.persist();
      this.notify();
    }
  }

  private async persist(): Promise<void> {
    if (this.cookies.size === 0) {
      await this.storage.deleteItem(STORAGE_KEY);
      return;
    }
    const obj: Record<string, string> = {};
    for (const [k, v] of this.cookies.entries()) obj[k] = v;
    await this.storage.setItem(STORAGE_KEY, JSON.stringify(obj));
  }

  async clear(): Promise<void> {
    this.cookies.clear();
    this.hydrated = true;
    await this.storage.deleteItem(STORAGE_KEY);
    this.notify();
  }
}

export const cookieJar = new SecureCookieJar();
