/** Refund states that still change on the server. */
export const IN_FLIGHT_REFUND = ["requested", "processing"] as const;
export const REFUND_POLL_MS = 5_000;
/** Polling stops after this many refetches (about one minute) and the user can refresh manually. */
export const REFUND_MAX_POLLS = 12;

export function nextRefundPollDelay(hasInFlight: boolean, pollsDone: number): number | false {
  return hasInFlight && pollsDone < REFUND_MAX_POLLS ? REFUND_POLL_MS : false;
}
