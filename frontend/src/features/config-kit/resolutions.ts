/**
 * PENDING POLICY DECISION: how bookings affected by a new version are resolved is not final.
 * These two options are provisional labels. The value is sent as `resolution`; the wire adapter
 * turns it into the backend's `{acknowledgeExistingBookings, note}` using the label as the note.
 */
export const RESOLUTIONS = [
  { value: "keep-existing", label: "Keep affected bookings on their original terms" },
  { value: "flag-for-attention", label: "Flag affected bookings on Attention Needed for manual handling" },
] as const;
