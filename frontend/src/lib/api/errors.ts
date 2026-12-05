/** Normalized API error. Every failure surfaces as this class (see api-contracts.md envelope). */
export interface FieldErrors {
  [field: string]: string[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors?: FieldErrors;
  readonly correlationId?: string;
  readonly retryAfterSeconds?: number;
  readonly details?: unknown;

  constructor(init: {
    status: number;
    code: string;
    message: string;
    fieldErrors?: FieldErrors;
    correlationId?: string;
    retryAfterSeconds?: number;
    details?: unknown;
  }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.fieldErrors = init.fieldErrors;
    this.correlationId = init.correlationId;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.details = init.details;
  }

  get isAuth(): boolean {
    return this.status === 401;
  }
}

const DEFAULT_CODES: Record<number, string> = {
  400: "INVALID_INPUT",
  401: "AUTH_REQUIRED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "VERSION_CONFLICT",
  422: "INVALID_TRANSITION",
  429: "RATE_LIMITED",
  503: "DEPENDENCY_UNAVAILABLE",
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Convert an HTTP failure into ApiError. Accepts any body: a well-formed envelope,
 * a non-JSON body, or nothing. Never throws.
 */
export function normalizeError(
  status: number,
  body: unknown,
  headers?: { get(name: string): string | null },
): ApiError {
  const env = isRecord(body) ? body : {};
  const code =
    typeof env.code === "string" && env.code ? env.code : (DEFAULT_CODES[status] ?? "UNKNOWN_ERROR");
  const message =
    typeof env.message === "string" && env.message ? env.message : `Request failed with status ${status}`;

  let fieldErrors: FieldErrors | undefined;
  if (Array.isArray(env.fieldErrors)) {
    // Published contract (ErrorEnvelopeDto): fieldErrors is [{ path, message, code? }].
    fieldErrors = {};
    for (const item of env.fieldErrors) {
      if (isRecord(item) && typeof item.path === "string" && typeof item.message === "string") {
        (fieldErrors[item.path] ??= []).push(item.message);
      }
    }
  } else if (isRecord(env.fieldErrors)) {
    fieldErrors = {};
    for (const [k, v] of Object.entries(env.fieldErrors)) {
      if (Array.isArray(v)) fieldErrors[k] = v.filter((x): x is string => typeof x === "string");
      else if (typeof v === "string") fieldErrors[k] = [v];
    }
  }

  const headerCid = headers?.get("x-correlation-id") ?? undefined;
  const correlationId = typeof env.correlationId === "string" ? env.correlationId : headerCid;

  let retryAfterSeconds: number | undefined;
  const ra = headers?.get("retry-after");
  if (ra && /^\d+$/.test(ra)) retryAfterSeconds = Number(ra);

  return new ApiError({
    status,
    code,
    message,
    fieldErrors,
    correlationId,
    retryAfterSeconds,
    details: env.details,
  });
}

export const networkError = (cause?: unknown): ApiError =>
  new ApiError({
    status: 0,
    code: "NETWORK_ERROR",
    message: cause instanceof Error ? cause.message : "Network request failed",
  });

export const contractError = (path: string, detail: string): ApiError =>
  new ApiError({
    status: 502,
    code: "CONTRACT_MISMATCH",
    message: `Response for ${path} did not match the API contract: ${detail}`,
  });

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;
