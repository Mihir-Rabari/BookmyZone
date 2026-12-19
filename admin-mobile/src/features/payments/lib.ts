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

/** Same as parseMajorToMinor but allows zero (for cash pay-later). */
export function parseMajorToMinorAllowZero(input: string): string | null {
  const cleaned = input.trim().replace(/,/g, "");
  if (/^0+(\.0{1,2})?$/.test(cleaned)) return "0";
  return parseMajorToMinor(cleaned);
}

export const minorToMajorInput = (m: Money): string => {
  const v = BigInt(m.amountMinor);
  return `${v / 100n}.${String(v % 100n).padStart(2, "0")}`;
};

export function rupeesToMinor(input: string): string | null {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!m) return null;
  return String(BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0"));
}

export function minorToRupees(minor: string): string {
  const n = BigInt(minor);
  const frac = n % 100n;
  return frac === 0n ? String(n / 100n) : `${n / 100n}.${String(frac).padStart(2, "0")}`;
}
