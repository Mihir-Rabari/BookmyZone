import { ApiError } from "./errors";

export interface ErrorInfo {
  title: string;
  message: string;
  /** True when retrying the same operation is safe (reads, transient failures). */
  retryable: boolean;
}

/** Actionable text per stable error code (bmz-backend error-catalog.md). */
const BY_CODE: Record<string, Omit<ErrorInfo, "retryable"> & { retryable?: boolean }> = {
  INVALID_INPUT: { title: "Check the form", message: "Some fields need attention." },
  INVALID_INTERVAL: { title: "Invalid time range", message: "The end time must be after the start time." },
  INVALID_DURATION: { title: "Invalid duration", message: "Choose a duration allowed by the venue policy." },
  INVALID_PLAYER_COUNT: { title: "Invalid player count", message: "This station does not support that number of players." },
  INVALID_CONFIG: { title: "Invalid configuration", message: "The configuration is not valid." },
  AUTH_REQUIRED: { title: "Sign in required", message: "Sign in to continue." },
  SESSION_EXPIRED: { title: "Session expired", message: "Your session expired. Sign in again." },
  MFA_REQUIRED: { title: "Verification required", message: "Complete multi-factor verification to continue." },
  PASSWORD_CHANGE_REQUIRED: { title: "Change your password", message: "Your temporary password must be replaced before you continue." },
  TEMP_PASSWORD_EXPIRED: { title: "Temporary password expired", message: "This temporary password has expired. Ask an administrator to issue a new one." },
  FORBIDDEN: { title: "Not allowed", message: "You do not have permission for this action." },
  PREMIUM_ACCESS_REQUIRED: { title: "Premium access required", message: "This resource needs a membership with premium access." },
  NOT_FOUND: { title: "Not found", message: "This item does not exist or you cannot access it." },
  STATION_CONFLICT: { title: "Station no longer free", message: "Another booking took this time. Refresh availability and pick another slot.", retryable: true },
  ACCESSORY_STOCK_EXHAUSTED: { title: "Accessory unavailable", message: "No accessory stock is left for this time. Pick another time or remove it." },
  VERSION_CONFLICT: { title: "Changed by someone else", message: "This record changed. Refresh to see the latest version, then try again.", retryable: true },
  IDEMPOTENCY_MISMATCH: { title: "Request mismatch", message: "This request conflicts with an earlier one. Reload and start again." },
  SHIFT_LIMIT: { title: "Shift limit reached", message: "This booking has already used its one allowed shift." },
  HOLD_EXPIRED: { title: "Hold expired", message: "The payment hold expired. Check availability and create a new booking." },
  REWARD_BALANCE_CONFLICT: { title: "Reward balance changed", message: "The reward balance changed. Request a new quote." },
  PAYMENT_STATE_CONFLICT: { title: "Payment state changed", message: "The payment is in a different state now. Refresh to see it." },
  DUPLICATE_UTR: { title: "UTR already used", message: "This UTR is already recorded on another payment. Check the number and try again." },
  PAYMENT_METHOD_DISABLED: { title: "Payment method unavailable", message: "This payment method is turned off. Choose Cash or UPI." },
  CONFIG_UNSUPPORTED: { title: "Not supported on this screen", message: "This configuration uses options this screen cannot show or edit without losing data. Nothing was changed." },
  CONFIG_BOOKING_CONFLICT: { title: "Existing bookings affected", message: "Resolve the listed conflicts before publishing this change." },
  INCOMPATIBLE_GAME: { title: "Game not supported", message: "This game cannot be played on the selected station." },
  INCOMPATIBLE_ACCESSORY: { title: "Accessory not supported", message: "This accessory cannot be used with the selected station or game." },
  RESOURCE_INACTIVE: { title: "Resource inactive", message: "A selected resource is archived or inactive." },
  SLOT_UNAVAILABLE: { title: "Not free any more", message: "A station of this booking or bundle is taken for that time. Pick another time or station.", retryable: true },
  ACCESSORY_LIMIT: { title: "Too many accessories", message: "This booking has more accessories than the venue allows. Remove some, or raise the limit in Settings." },
  ACCESSORY_NOT_ALLOWED: { title: "No accessories on this bundle", message: "This bundle does not allow accessories. Remove them." },
  HALF_HOUR_NOT_BOOKABLE: { title: "No 30 minute price", message: "A 30 minute booking has no price here. Choose 60 minutes or set a 30 minute price in Pricing." },
  PLAYERS_NOT_SUPPORTED: { title: "Player count not supported", message: "This option has no price for that number of players. Change the players or add a price in Pricing." },
  AUTOPAY_DISABLED: { title: "Autopay is off", message: "Autopay is turned off for this venue." },
  PRICE_MISSING: { title: "No price configured", message: "Add a price for this combination in Pricing." },
  OUTSIDE_WORKING_HOURS: { title: "Outside working hours", message: "The venue is closed at that time." },
  SHOWUP_EXPIRED: { title: "Show-up window ended", message: "The arrival grace period has passed. Use the Attention Needed workflow." },
  MEMBERSHIP_INTERVAL_INVALID: { title: "Membership period invalid", message: "The membership dates are not valid." },
  REWARD_EXPIRED: { title: "Reward expired", message: "This reward is no longer available." },
  SHIFT_PARTIAL_ONLY: { title: "Only a partial shift fits", message: "The full duration is not available at that time." },
  INVALID_TRANSITION: { title: "Action not allowed now", message: "This action is not allowed in the current state." },
  REFUND_LIMIT: { title: "Refund limit exceeded", message: "The refund amount exceeds what was paid." },
  RATE_LIMITED: { title: "Too many requests", message: "Wait a moment and try again.", retryable: true },
  TOO_MANY_REQUESTS: { title: "Too many requests", message: "Wait a moment and try again.", retryable: true },
  INVALID_EMAIL_OR_PASSWORD: { title: "Sign in failed", message: "The email or password is not correct." },
  INVALID_PASSWORD: { title: "Incorrect password", message: "That password is not correct." },
  INVALID_CODE: { title: "Invalid code", message: "That code is not correct. Try the current code from your authenticator app." },
  INVALID_TWO_FACTOR_COOKIE: { title: "Verification expired", message: "Your verification step expired. Sign in again." },
  PASSWORD_UNCHANGED: { title: "Choose a different password", message: "The new password must differ from your current one." },
  INVALID_ORIGIN: { title: "Connection mismatch", message: "The server rejected this app origin. Update the app or contact support." },
  VALIDATION_ERROR: { title: "Check the form", message: "Some fields need attention." },
  BAD_REQUEST: { title: "Check the form", message: "Some fields need attention." },
  DEPENDENCY_UNAVAILABLE: { title: "Service unavailable", message: "A dependency is temporarily unavailable. Try again shortly.", retryable: true },
  NETWORK_ERROR: { title: "Cannot reach the server", message: "Check your connection and try again.", retryable: true },
  CONTRACT_MISMATCH: { title: "Unexpected response", message: "The server response did not match what this app expects. Report this to support." },
};

export function describeError(error: unknown): ErrorInfo {
  if (error instanceof ApiError) {
    const known = BY_CODE[error.code];
    const transient = error.status === 0 || error.status === 429 || error.status === 503;
    if (known) {
      return {
        title: known.title,
        message: known.message,
        retryable: known.retryable ?? transient,
      };
    }
    return {
      title: "Something went wrong",
      message: error.correlationId
        ? "An unexpected error occurred. Quote the reference when contacting support."
        : "An unexpected error occurred.",
      retryable: transient,
    };
  }
  return { title: "Something went wrong", message: "An unexpected error occurred.", retryable: true };
}

/** Whether a failed READ query should be retried automatically. Writes never auto-retry. */
export function shouldRetryRead(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  return error instanceof ApiError && (error.status === 0 || error.status === 503 || error.status === 429);
}

/** Backoff for retries. Honors Retry-After on 429. */
export function retryDelayMs(attempt: number, error: unknown): number {
  if (error instanceof ApiError && error.retryAfterSeconds !== undefined) {
    return Math.min(error.retryAfterSeconds * 1000, 30_000);
  }
  return Math.min(1000 * 2 ** attempt, 8000);
}
