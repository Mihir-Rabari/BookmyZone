import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * Pill used for statuses and counts. One tone map for the whole app:
 * success (done, paid, free) | warning (needs a nudge, ending soon) | danger (overrun, failed) |
 * info (booked, scheduled) | accent (live, brand) | neutral (inactive, ended, maintenance).
 * Pair the tone with an icon or `dot` so colour is never the only cue (see StatusBadge).
 */
export const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-[var(--cmp-badge-radius)] border px-2 py-0.5 text-caption font-medium whitespace-nowrap",
  {
    variants: {
      tone: {
        neutral: "border-tone-neutral-border bg-tone-neutral-bg text-tone-neutral-fg",
        success: "border-tone-success-border bg-tone-success-bg text-tone-success-fg",
        warning: "border-tone-warning-border bg-tone-warning-bg text-tone-warning-fg",
        danger: "border-tone-danger-border bg-tone-danger-bg text-tone-danger-fg",
        info: "border-tone-info-border bg-tone-info-bg text-tone-info-fg",
        accent: "border-tone-accent-border bg-tone-accent-bg text-tone-accent-fg",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {
  /** Small coloured dot before the label (use when there is no icon). */
  dot?: boolean;
}

export function Badge({ className, tone, dot, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ tone }), className)} {...props}>
      {dot ? <span aria-hidden="true" className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}
