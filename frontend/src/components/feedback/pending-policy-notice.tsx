import type { ReactNode } from "react";
import { Icon } from "@/design-system/icons";
import { cn } from "@/lib/utils";

/**
 * Marks a setting whose business policy is still proposed or unresolved
 * (final-business-policies.md). The value is stored and sent as entered; the
 * server decides how it is applied. Never hardcode a policy answer next to it.
 */
export function PendingPolicyNotice({
  title = "Policy pending",
  children,
  className,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="note"
      data-testid="pending-policy-notice"
      className={cn(
        "flex gap-2 rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg",
        className,
      )}
    >
      <Icon name="warning" className="mt-0.5 shrink-0" />
      <div className="flex flex-col gap-0.5">
        <p className="font-medium">{title}</p>
        <p>{children}</p>
      </div>
    </div>
  );
}
