import type { ReactNode } from "react";
import { Icon, type IconName } from "@/design-system/icons";
import type { Tone } from "@/design-system/patterns/status";
import { cn } from "@/lib/utils";
import { Card } from "./card";
import { Skeleton } from "./skeleton";

const ICON_TONE: Record<Tone, string> = {
  neutral: "bg-surface-muted text-foreground-muted",
  success: "bg-tone-success-bg text-tone-success-fg",
  warning: "bg-tone-warning-bg text-tone-warning-fg",
  danger: "bg-tone-danger-bg text-tone-danger-fg",
  info: "bg-tone-info-bg text-tone-info-fg",
  accent: "bg-primary-subtle text-primary-text",
};

/**
 * KPI tile: caption label, big tabular value, optional hint and trend, tinted icon.
 * - tone colours the icon tile (accent = brand, warning/danger when the number needs eyes).
 * - trend: { label: "+12% vs yesterday", direction: "up" | "down" | "flat" }; up is green, down is red.
 * - loading shows a skeleton of the same size, so the tile does not jump when data arrives.
 * Wrap it in a Link for a clickable tile; use `interactive` to get the hover affordance.
 */
export function StatTile({
  label,
  value,
  hint,
  icon,
  tone = "accent",
  trend,
  loading,
  interactive,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: IconName;
  tone?: Tone;
  trend?: { label: string; direction: "up" | "down" | "flat" };
  loading?: boolean;
  interactive?: boolean;
  className?: string;
}) {
  return (
    <Card padding="md" interactive={interactive} className={cn("flex flex-col gap-3", className)}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-body font-medium text-foreground-muted">{label}</span>
        {icon ? (
          <span className={cn("inline-flex size-9 items-center justify-center rounded-xl", ICON_TONE[tone])}>
            <Icon name={icon} size="metric" />
          </span>
        ) : null}
      </div>
      {loading ? <Skeleton className="h-8 w-28" /> : <div className="text-stat">{value}</div>}
      {hint || trend ? (
        <div className="flex flex-wrap items-center gap-x-2 text-caption text-foreground-muted">
          {trend ? (
            <span
              className={cn(
                "inline-flex items-center gap-1 font-medium",
                trend.direction === "up" && "text-tone-success-fg",
                trend.direction === "down" && "text-tone-danger-fg",
              )}
            >
              <Icon name="trendUp" size="inline" className={trend.direction === "down" ? "rotate-180" : trend.direction === "flat" ? "opacity-60" : ""} />
              {trend.label}
            </span>
          ) : null}
          {hint ? <span>{hint}</span> : null}
        </div>
      ) : null}
    </Card>
  );
}
