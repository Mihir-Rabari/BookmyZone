import type { CancellationPolicy } from '../config/policy-schemas';

export interface CancellationInput {
  policy: CancellationPolicy;
  /** Sum of captured payments for the booking (integer paise). */
  capturedMinor: number;
  /** Refunds already requested or processed against those payments. */
  previousRefundsMinor: number;
  startAt: Date;
  now: Date;
}
export interface CancellationOutcome {
  feeMinor: number;
  refundMinor: number;
}

/**
 * Fee is fixed OR percentage (never both) of the captured amount, capped at what was captured,
 * rounded half-up to a whole minor unit once. Refund = captured - fee - refunds already made (never negative).
 * A cancellation made at least freeUntilMinutesBefore minutes (> 0) before the start is free; 0 means no free window.
 */
export function computeCancellation(i: CancellationInput): CancellationOutcome {
  const captured = BigInt(i.capturedMinor);
  let fee = 0n;
  const minutesBefore = (i.startAt.getTime() - i.now.getTime()) / 60_000;
  const free = i.policy.mode === 'none' || (i.policy.freeUntilMinutesBefore > 0 && minutesBefore >= i.policy.freeUntilMinutesBefore);
  if (!free) {
    if (i.policy.mode === 'fixed') fee = BigInt(i.policy.fixedMinor ?? '0');
    else if (i.policy.mode === 'percent') {
      const basisPoints = BigInt(Math.round((i.policy.percent ?? 0) * 100));
      fee = (captured * basisPoints + 5000n) / 10000n;
    }
  }
  if (fee > captured) fee = captured;
  let refund = captured - fee - BigInt(i.previousRefundsMinor);
  if (refund < 0n) refund = 0n;
  return { feeMinor: Number(fee), refundMinor: Number(refund) };
}
