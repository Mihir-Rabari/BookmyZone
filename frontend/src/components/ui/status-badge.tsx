import { Icon } from "@/design-system/icons";
import { describeStatus, type StatusKind } from "@/design-system/patterns/status";
import { Badge } from "./badge";

/** Status pill: tone color + distinct icon + text, so color is never the only cue. */
export function StatusBadge({
  kind,
  value,
  className,
}: {
  kind: StatusKind;
  value: string;
  className?: string;
}) {
  const d = describeStatus(kind, value);
  return (
    <Badge tone={d.tone} className={className} data-status={`${kind}:${value}`}>
      <Icon name={d.icon} size="inline" className="size-3.5" />
      {d.label}
    </Badge>
  );
}
