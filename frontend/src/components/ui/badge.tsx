import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-[var(--cmp-badge-radius)] border px-2 py-0.5 text-xs font-medium",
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

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
