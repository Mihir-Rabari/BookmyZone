import type { TokenIssue, TokenSource } from "./types";

const REF = /^\{([^{}]+)\}$/;
const KEY = /^[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*$/;

export const cssName = (prefix: "p" | "c" | "cmp", key: string): string =>
  `--${prefix}-${key.replace(/\./g, "-")}`;

/** Returns the referenced key if `value` is exactly "{key}", else null. */
export function parseRef(value: string): string | null {
  const m = REF.exec(value.trim());
  return m ? m[1] : null;
}

/** Resolve a reference to a CSS var() expression, or null when it does not exist. */
export function refToVar(key: string, src: TokenSource): string | null {
  if (key in src.semantic) return `var(${cssName("c", key)})`;
  if (key in src.primitives) return `var(${cssName("p", key)})`;
  return null;
}

/** Resolve a primitive reference all the way to its literal value (for tests/tools). */
export function resolvePrimitive(key: string, src: TokenSource): string | null {
  const v = src.primitives[key];
  return v === undefined ? null : v;
}

/** Validate token source: bad keys, missing references, literals in semantic layer. */
export function validateTokens(src: TokenSource): TokenIssue[] {
  const issues: TokenIssue[] = [];
  const checkKey = (key: string) => {
    if (!KEY.test(key)) issues.push({ kind: "bad-key", key, detail: "invalid token key" });
  };
  Object.keys(src.primitives).forEach(checkKey);
  Object.keys(src.semantic).forEach(checkKey);
  Object.keys(src.components).forEach(checkKey);

  for (const [key, val] of Object.entries(src.semantic)) {
    for (const mode of ["light", "dark"] as const) {
      const ref = parseRef(val[mode]);
      if (ref === null) {
        issues.push({ kind: "literal-in-semantic", key: `${key}.${mode}`, detail: val[mode] });
      } else if (!(ref in src.primitives)) {
        issues.push({ kind: "missing-reference", key: `${key}.${mode}`, detail: ref });
      }
    }
  }
  for (const [key, val] of Object.entries(src.components)) {
    const ref = parseRef(val);
    if (ref !== null && refToVar(ref, src) === null) {
      issues.push({ kind: "missing-reference", key, detail: ref });
    }
  }
  for (const v of src.verified) {
    if (!(v in src.primitives)) {
      issues.push({ kind: "missing-reference", key: v, detail: "verified key not in primitives" });
    }
  }
  return issues;
}
