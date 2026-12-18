import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("bmz-skeleton rounded-md bg-surface-muted", className)}
      {...props}
    />
  );
}

/**
 * Placeholder that mirrors a table or list: a faint header bar, then `rows` rows with `cols` cells of
 * varying width. Use while a list loads so content fades in where the skeleton was (no layout jump).
 */
export function SkeletonRows({ rows = 6, cols = 5, className }: { rows?: number; cols?: number; className?: string }) {
  const widths = ["w-3/4", "w-1/2", "w-2/3", "w-5/6", "w-1/3"];
  return (
    <div aria-hidden="true" className={cn("overflow-hidden rounded-lg border bg-surface", className)}>
      <div className="flex gap-4 border-b bg-surface-muted px-4 py-3">
        {Array.from({ length: cols }, (_, c) => (
          <Skeleton key={c} className="h-3 flex-1 bg-border" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-4 border-b px-4 py-3.5 last:border-0">
          {Array.from({ length: cols }, (_, c) => (
            <div key={c} className="flex-1">
              <Skeleton className={cn("h-3.5", widths[(r + c) % widths.length])} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
