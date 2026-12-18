import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * Surface system. Every panel on every screen is a Card (or a SectionCard built on it).
 * - elevation: "flat" (hairline only, for nested blocks) | "raised" (default) | "floating" (popover-like emphasis)
 * - padding: "none" (use CardHeader/CardContent), "sm" 12px, "md" 16px, "lg" 20px
 * - interactive: the whole card is a link/button target: hover lifts 1px and tints the border green.
 * Hover only changes border/shadow/1px lift; never scale.
 */
export const cardVariants = cva(
  "bmz-card rounded-[var(--cmp-card-radius)] border bg-surface text-foreground",
  {
    variants: {
      elevation: {
        flat: "bg-surface-muted/40",
        raised: "shadow-[var(--cmp-card-shadow)]",
        floating: "shadow-[var(--p-shadow-md)]",
      },
      padding: { none: "", sm: "p-3", md: "p-4", lg: "p-5" },
      interactive: {
        true: "bmz-card-interactive cursor-pointer hover:-translate-y-px motion-reduce:hover:translate-y-0",
        false: "",
      },
    },
    defaultVariants: { elevation: "raised", padding: "none", interactive: false },
  },
);

export interface CardProps extends HTMLAttributes<HTMLDivElement>, VariantProps<typeof cardVariants> {}

export function Card({ className, elevation, padding, interactive, ...props }: CardProps) {
  return <div className={cn(cardVariants({ elevation, padding, interactive }), className)} {...props} />;
}
export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 p-4 pb-2", className)} {...props} />;
}
export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-section-title", className)} {...props} />;
}
export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4 pt-2", className)} {...props} />;
}
