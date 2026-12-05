/**
 * Stable error catalog (docs/backend/error-catalog.md). Codes never change meaning;
 * the HTTP status mapping below is frozen with the OpenAPI contract.
 */
export const ERROR_CATALOG = {
  // 400
  INVALID_INPUT: 400,
  INVALID_INTERVAL: 400,
  INVALID_DURATION: 400,
  INVALID_PLAYER_COUNT: 400,
  INVALID_CONFIG: 400,
  // 401
  AUTH_REQUIRED: 401,
  SESSION_EXPIRED: 401,
  MFA_REQUIRED: 401,
  // 403
  FORBIDDEN: 403,
  PREMIUM_ACCESS_REQUIRED: 403,
  PASSWORD_CHANGE_REQUIRED: 403,
  TEMP_PASSWORD_EXPIRED: 403,
  // 404
  NOT_FOUND: 404,
  // 409
  STATION_CONFLICT: 409,
  ACCESSORY_STOCK_EXHAUSTED: 409,
  VERSION_CONFLICT: 409,
  IDEMPOTENCY_MISMATCH: 409,
  SHIFT_LIMIT: 409,
  HOLD_EXPIRED: 409,
  REWARD_BALANCE_CONFLICT: 409,
  INCLUDED_BALANCE_CONFLICT: 409,
  PAYMENT_STATE_CONFLICT: 409,
  CONFIG_BOOKING_CONFLICT: 409,
  DUPLICATE_UTR: 409,
  // 422
  INCOMPATIBLE_GAME: 422,
  INCOMPATIBLE_ACCESSORY: 422,
  RESOURCE_INACTIVE: 422,
  PRICE_MISSING: 422,
  HALF_HOUR_NOT_BOOKABLE: 422,
  ACCESSORY_LIMIT: 422,
  PLAYERS_NOT_SUPPORTED: 422,
  OUTSIDE_WORKING_HOURS: 422,
  SHOWUP_EXPIRED: 422,
  MEMBERSHIP_INTERVAL_INVALID: 422,
  REWARD_EXPIRED: 422,
  SHIFT_PARTIAL_ONLY: 422,
  INVALID_TRANSITION: 422,
  REFUND_LIMIT: 422,
  PAYMENT_METHOD_DISABLED: 422,
  AUTOPAY_DISABLED: 422,
  // 429
  RATE_LIMITED: 429,
  // 501 (not part of the frozen catalog; used only by planned-but-unimplemented routes)
  NOT_IMPLEMENTED: 501,
  // 503
  DEPENDENCY_UNAVAILABLE: 503,
  // 500 (unknown error, only correlation id is exposed)
  INTERNAL_ERROR: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_CATALOG;

export interface FieldError {
  path: string;
  message: string;
  code?: string;
}

export interface ErrorEnvelope {
  code: ErrorCode;
  message: string;
  fieldErrors?: FieldError[];
  correlationId: string;
  details?: Record<string, unknown>;
}
