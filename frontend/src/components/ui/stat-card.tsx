import type { ReactNode } from "react";
import type { IconName } from "@/design-system/icons";
import { StatTile } from "./stat-tile";

/** Backwards-compatible name for StatTile (same look). New code should use StatTile. */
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
  return <StatTile label={label} value={value} hint={hint} icon={icon} loading={loading} />;
}
