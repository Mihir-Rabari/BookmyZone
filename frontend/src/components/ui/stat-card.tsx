import type { ReactNode } from "react";
import { Icon, type IconName } from "@/design-system/icons";
import { Card } from "./card";
import { CountUp } from "./count-up";
import { Skeleton } from "./skeleton";

export function StatCard({
  label,
  value,
  hint,
  icon,
  loading,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: IconName;
  loading?: boolean;
}) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <div className="flex items-center justify-between text-foreground-muted">
        <span className="text-sm">{label}</span>
        {icon ? <Icon name={icon} size="metric" /> : null}
      </div>
      {loading ? (
        <Skeleton className="h-8 w-24" />
      ) : (
        <div className="text-2xl font-semibold tabular-nums"><CountUp value={value} /></div>
      )}
      {hint ? <span className="text-xs text-foreground-subtle">{hint}</span> : null}
    </Card>
  );
}
