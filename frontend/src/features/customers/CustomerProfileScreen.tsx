"use client";

import { ScreenFrame } from "@/components/layout/screen-frame";

/** Owned by the customers feature. Replace the body; keep the ScreenFrame. */
export function CustomerProfileScreen({ id }: { id: string }) {
  return <ScreenFrame key={id} path="/customers" title="Customer profile" />;
}
