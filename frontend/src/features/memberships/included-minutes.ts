/** U-5 lifecycle of membership included minutes. The server applies it; this is the wording shown to admins. */
export const INCLUDED_LIFECYCLE = [
  { state: "Reserved", rule: "Held when a booking is made." },
  { state: "Consumed", rule: "Used when the session is completed." },
  { state: "Released", rule: "Returned to the balance when the booking is cancelled or the hold expires." },
  { state: "Forfeited", rule: "Lost when a no-show is confirmed." },
] as const;

export interface IncludedFigures {
  includedMinutes: number;
  reservedMinutes?: number;
  redeemedMinutes: number;
}

/** The server reports consumed and forfeited minutes together as used. Remaining is shown only from the server figures. */
export function includedRemaining(f: IncludedFigures): number {
  return Math.max(0, f.includedMinutes - (f.reservedMinutes ?? 0) - f.redeemedMinutes);
}
