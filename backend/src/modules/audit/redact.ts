const SENSITIVE = /(pass(word)?|secret|token|cookie|authorization|otp|totp|backup.?code|signature|card|cvv|api.?key)/i;

/** Recursively replaces values of sensitive-looking keys. Applied to every audit payload and log field. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[truncated]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SENSITIVE.test(k) ? '[redacted]' : redact(v, depth + 1)]),
    );
  }
  return value;
}
