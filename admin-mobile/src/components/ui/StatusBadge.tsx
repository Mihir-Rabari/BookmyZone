import { describeStatus, type StatusKind } from "@/design-system/patterns/status";
import { Badge } from "./Badge";

export function StatusBadge({ kind, value }: { kind: StatusKind; value: string }) {
  const d = describeStatus(kind, value);
  return (
    <Badge tone={d.tone} icon={d.icon}>
      {d.label}
    </Badge>
  );
}
