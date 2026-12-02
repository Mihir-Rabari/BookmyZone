"use client";

import { ScreenFrame } from "@/components/layout/screen-frame";

/** Owned by the bookings feature. Replace the body; keep the ScreenFrame. */
export function BookingWizardScreen() {
  return <ScreenFrame path="/bookings" title="New booking" />;
}
