import { ApiError } from "@/lib/api/errors";

/**
 * Sensitive admin actions (publishing prices, hours and policies, refunds, ...) need an authenticator code entered within the last few
 * minutes. The backend answers 401 MFA_REQUIRED with details.reason "step_up_required" while the person is still signed in. That is NOT
 * a lost session: it must not clear the form they are filling in or send them to the login page.
 */
export function isStepUpRequired(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 401 || e.code !== "MFA_REQUIRED") return false;
  const d = e.details as { reason?: unknown } | undefined;
  return d?.reason === "step_up_required";
}

type Handler = () => Promise<boolean>;
let handler: Handler | null = null;
let pending: Promise<boolean> | null = null;

/** The mounted dialog registers itself here. Returns an unregister function. */
export function setStepUpHandler(h: Handler): () => void {
  handler = h;
  return () => {
    if (handler === h) handler = null;
  };
}

/** Asks the person for a fresh authenticator code. Resolves true once verified, false if cancelled or nothing can ask. Concurrent calls share one prompt. */
export function requestStepUp(): Promise<boolean> {
  if (!handler) return Promise.resolve(false);
  pending ??= handler().finally(() => {
    pending = null;
  });
  return pending;
}
