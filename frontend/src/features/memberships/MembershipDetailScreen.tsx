"use client";

import { ScreenFrame } from "@/components/layout/screen-frame";

/** Owned by the memberships feature. Replace the body; keep the ScreenFrame. */
export function MembershipDetailScreen({ id }: { id: string }) {
  return <ScreenFrame key={id} path="/memberships" title="Membership details" />;
}
