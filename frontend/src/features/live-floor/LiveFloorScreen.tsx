"use client";

import { ScreenFrame } from "@/components/layout/screen-frame";

/** Owned by the live-floor feature. Replace the body; keep the ScreenFrame. */
export function LiveFloorScreen() {
  return <ScreenFrame path="/live-floor" />;
}
