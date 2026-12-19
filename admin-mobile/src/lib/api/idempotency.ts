import * as Crypto from "expo-crypto";

/** Generate a fresh Idempotency-Key using expo-crypto when available. */
export function createIdempotencyKey(): string {
  try {
    if (typeof Crypto.randomUUID === "function") return Crypto.randomUUID();
  } catch {
    // Fallback below.
  }
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** Deterministic JSON (sorted keys) used to decide whether two payloads are the same intent. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

export interface IntentKeys {
  /** Same key while the payload for this intent is unchanged (safe retry); new key when it changes. */
  keyFor(intent: string, payload: unknown): string;
  /** Forget an intent after it succeeded so the next submit is a new action. */
  release(intent: string): void;
}

/**
 * Per-component store. Use one per form/dialog:
 *   const keys = useRef(createIntentKeys()).current;
 *   mutate({ ...payload, idempotencyKey: keys.keyFor("create-booking", payload) });
 */
export function createIntentKeys(generate: () => string = createIdempotencyKey): IntentKeys {
  const store = new Map<string, { fingerprint: string; key: string }>();
  return {
    keyFor(intent, payload) {
      const fingerprint = stableStringify(payload);
      const cur = store.get(intent);
      if (cur && cur.fingerprint === fingerprint) return cur.key;
      const key = generate();
      store.set(intent, { fingerprint, key });
      return key;
    },
    release(intent) {
      store.delete(intent);
    },
  };
}
