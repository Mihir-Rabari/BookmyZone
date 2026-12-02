import { describe, expect, it } from "vitest";
import { createIdempotencyKey, createIntentKeys, stableStringify } from "./idempotency";

describe("idempotency keys", () => {
  it("generates distinct keys", () => {
    expect(createIdempotencyKey()).not.toBe(createIdempotencyKey());
  });
  it("stableStringify ignores key order and undefined", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: undefined } })).toBe(stableStringify({ a: { d: 2 }, b: 1 }));
  });
  it("reuses the key for a retry of the same payload", () => {
    const keys = createIntentKeys();
    const a = keys.keyFor("booking.create", { quoteId: "q1", total: 1 });
    expect(keys.keyFor("booking.create", { total: 1, quoteId: "q1" })).toBe(a);
  });
  it("issues a new key when the payload changes", () => {
    const keys = createIntentKeys();
    const a = keys.keyFor("booking.create", { quoteId: "q1" });
    expect(keys.keyFor("booking.create", { quoteId: "q2" })).not.toBe(a);
  });
  it("keeps intents independent and issues a new key after release", () => {
    const keys = createIntentKeys();
    const a = keys.keyFor("a", { x: 1 });
    expect(keys.keyFor("b", { x: 1 })).not.toBe(a);
    keys.release("a");
    expect(keys.keyFor("a", { x: 1 })).not.toBe(a);
  });
});
