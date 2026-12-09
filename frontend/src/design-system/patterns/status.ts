import type { IconName } from "@/design-system/icons";

export type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "accent";

export interface StatusDescriptor {
  label: string;
  tone: Tone;
  /** Non-color cue: every status has a distinct icon plus its text label. */
  icon: IconName;
}

/**
 * Single semantic status mapping for the whole app. Domain value names follow
 * bmz-backend state-machines.md. Add a status here, never in a feature.
 */
export const STATUS_MAP = {
  floor: {
    available: { label: "Available", tone: "success", icon: "success" },
    hold: { label: "On hold", tone: "warning", icon: "clock" },
    booked: { label: "Booked", tone: "info", icon: "calendar" },
    live: { label: "In session", tone: "accent", icon: "play" },
    offline: { label: "Offline", tone: "neutral", icon: "pause" },
  },
  booking: {
    pending_payment: { label: "Pending payment", tone: "warning", icon: "clock" },
    confirmed: { label: "Confirmed", tone: "info", icon: "check" },
    live: { label: "Live", tone: "accent", icon: "play" },
    released_attention: { label: "Needs attention", tone: "danger", icon: "warning" },
    completed: { label: "Completed", tone: "success", icon: "success" },
    cancelled: { label: "Cancelled", tone: "neutral", icon: "close" },
    no_show: { label: "No-show", tone: "danger", icon: "error" },
    expired: { label: "Expired", tone: "neutral", icon: "clock" },
  },
  /** Display only (not a backend state, so not a filter): a confirmed booking whose money has not arrived. The slot is secured, the payment is not. */
  bookingDisplay: {
    booked: { label: "Booked", tone: "info", icon: "calendar" },
  },
  /** What the money says about a booking, independent of its state (server `payment.status`). */
  bookingPayment: {
    paid: { label: "Paid", tone: "success", icon: "success" },
    part_paid: { label: "Part paid", tone: "warning", icon: "clock" },
    unpaid: { label: "Unpaid", tone: "danger", icon: "warning" },
    nothing_due: { label: "Nothing due", tone: "neutral", icon: "check" },
    awaiting_confirmation: { label: "Awaiting confirmation", tone: "warning", icon: "clock" },
  },
  session: {
    live: { label: "Live", tone: "accent", icon: "play" },
    completed: { label: "Completed", tone: "success", icon: "success" },
  },
  attention: {
    open: { label: "Open", tone: "danger", icon: "warning" },
    resolved: { label: "Resolved", tone: "success", icon: "success" },
  },
  membership: {
    upcoming: { label: "Upcoming", tone: "info", icon: "calendar" },
    active: { label: "Active", tone: "success", icon: "success" },
    expired: { label: "Expired", tone: "neutral", icon: "clock" },
    cancelled: { label: "Renewal cancelled", tone: "warning", icon: "close" },
    pending_payment: { label: "Awaiting payment confirmation", tone: "warning", icon: "clock" },
    pending_confirmation: { label: "Awaiting UTR confirmation", tone: "warning", icon: "clock" },
  },
  payment: {
    created: { label: "Created", tone: "neutral", icon: "clock" },
    pending: { label: "Pending", tone: "warning", icon: "clock" },
    captured: { label: "Collected", tone: "success", icon: "success" },
    failed: { label: "Failed", tone: "danger", icon: "error" },
    partial_refund: { label: "Partly refunded", tone: "info", icon: "refresh" },
    refunded: { label: "Refunded", tone: "neutral", icon: "refresh" },
    voided: { label: "Marked unpaid", tone: "neutral", icon: "close" },
  },
  refund: {
    requested: { label: "Requested", tone: "warning", icon: "clock" },
    processing: { label: "Processing", tone: "info", icon: "refresh" },
    processed: { label: "Processed", tone: "success", icon: "success" },
    failed: { label: "Failed", tone: "danger", icon: "error" },
  },
} as const satisfies Record<string, Record<string, StatusDescriptor>>;

export type StatusKind = keyof typeof STATUS_MAP;
export type StatusValue<K extends StatusKind> = keyof (typeof STATUS_MAP)[K] & string;

const UNKNOWN: StatusDescriptor = { label: "Unknown", tone: "neutral", icon: "info" };

/** Resolve a status. Unknown backend values degrade to a neutral badge, never crash. */
export function describeStatus(kind: StatusKind, value: string): StatusDescriptor {
  const group = STATUS_MAP[kind] as Record<string, StatusDescriptor>;
  return group[value] ?? { ...UNKNOWN, label: value.replace(/_/g, " ") || UNKNOWN.label };
}
