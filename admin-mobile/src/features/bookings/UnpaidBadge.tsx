import { Badge } from "@/components/ui/Badge";
import type { Money } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";

export function UnpaidBadge({ due }: { due: Money | null | undefined }) {
  if (!due || BigInt(due.amountMinor) <= 0n) return null;
  return <Badge tone="warning">{`Unpaid ${formatMoney(due)}`}</Badge>;
}
