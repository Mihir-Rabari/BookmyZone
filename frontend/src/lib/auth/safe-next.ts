/** Only allow same-origin relative redirect targets (prevents open redirects). */
export function safeNext(next: string | null | undefined, fallback = "/overview"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (/^\/(login|mfa|reset-password)(\/|\?|$)/.test(next)) return fallback;
  return next;
}
