"use client";

import { Badge } from "@/components/ui/badge";
import type { Money } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";

/**
 * Money still owed while a session runs. This is the expected pay-at-end / part-paid state, so it is a badge on the
 * session (with a "Mark collected" action), not an Attention Needed case: Attention opens only if the session ends unpaid.
 */
export function UnpaidBadge({ due }: { due: Money | null | undefined }) {
  if (!due || BigInt(due.amountMinor) <= 0n) return null;
  return <Badge tone="warning">Unpaid {formatMoney(due)}</Badge>;
}
