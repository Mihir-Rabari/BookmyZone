import type { Tone } from "@/design-system/patterns/status";
import type { CalendarEvent } from "@/lib/api/schemas";

export const EVENT_LABEL: Record<CalendarEvent["type"], string> = {
  booking: "Bookings",
  session: "Sessions",
  hold: "Holds",
  membership_start: "Membership starts",
  membership_expiry: "Membership expiries",
  membership_renewal: "Membership renewals",
  maintenance: "Maintenance",
  holiday: "Holidays",
  closure: "Closures",
};

/** Tone class per event type; colors come from tokens only. */
export const EVENT_TONE: Record<CalendarEvent["type"], Tone> = {
  booking: "info",
  session: "accent",
  hold: "warning",
  membership_start: "success",
  membership_expiry: "danger",
  membership_renewal: "success",
  maintenance: "neutral",
  holiday: "neutral",
  closure: "neutral",
};

export const TONE_CLASS: Record<Tone, string> = {
  neutral: "border-tone-neutral-border bg-tone-neutral-bg text-tone-neutral-fg",
  success: "border-tone-success-border bg-tone-success-bg text-tone-success-fg",
  warning: "border-tone-warning-border bg-tone-warning-bg text-tone-warning-fg",
  danger: "border-tone-danger-border bg-tone-danger-bg text-tone-danger-fg",
  info: "border-tone-info-border bg-tone-info-bg text-tone-info-fg",
  accent: "border-tone-accent-border bg-tone-accent-bg text-tone-accent-fg",
};

/** Events that reserve a station (membership events never block resources). */
export const BLOCKING_TYPES: CalendarEvent["type"][] = ["booking", "session", "hold", "maintenance", "closure"];
