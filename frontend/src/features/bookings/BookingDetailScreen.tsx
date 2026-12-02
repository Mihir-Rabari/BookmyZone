"use client";

import { ScreenFrame } from "@/components/layout/screen-frame";

/** Owned by the bookings feature. Replace the body; keep the ScreenFrame. */
export function BookingDetailScreen({ id }: { id: string }) {
  return <ScreenFrame key={id} path="/bookings" title="Booking details" />;
}
