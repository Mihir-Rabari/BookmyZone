import { useCallback, useState } from "react";
import type { Money } from "@/lib/api/schemas";

/**
 * Parse a user-entered major-unit amount ("1250", "1250.5", "1,250.50") into a
 * minor-unit string without floating point math. Returns null when invalid or not positive.
 */
export function parseMajorToMinor(input: string): string | null {
  const cleaned = input.trim().replace(/,/g, "");
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!m) return null;
  const minor = BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
  return minor > 0n ? minor.toString() : null;
}

/** Same as parseMajorToMinor but allows zero (for counted cash). */
export function parseMajorToMinorAllowZero(input: string): string | null {
  const cleaned = input.trim().replace(/,/g, "");
  if (/^0+(\.0{1,2})?$/.test(cleaned)) return "0";
  return parseMajorToMinor(cleaned);
}

export const minorToMajorInput = (m: Money): string => {
  const v = BigInt(m.amountMinor);
  return `${v / 100n}.${String(v % 100n).padStart(2, "0")}`;
};

/** Exact money subtraction on minor-unit strings. */
export const subtractMoney = (a: Money, b: Money): Money => ({
  amountMinor: (BigInt(a.amountMinor) - BigInt(b.amountMinor)).toString(),
  currency: a.currency,
});

/** Cursor pagination state: a stack of cursors so Previous works with forward-only cursors. */
export function useCursorPager() {
  const [stack, setStack] = useState<string[]>([]);
  const cursor = stack.length ? stack[stack.length - 1] : undefined;
  const next = useCallback((c: string) => setStack((s) => [...s, c]), []);
  const previous = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const reset = useCallback(() => setStack([]), []);
  return { cursor, next, previous, reset, hasPrevious: stack.length > 0 };
}

export const ALL = "all";
