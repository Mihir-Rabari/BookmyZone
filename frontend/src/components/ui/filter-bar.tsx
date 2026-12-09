import type { FormEvent, ReactNode } from "react";
import { Button } from "./button";
import { cn } from "@/lib/utils";

/** Layout for list filters. Pair with useUrlState (src/lib/url-state) to keep filters in the URL. */
export function FilterBar({
  children,
  onReset,
  className,
  label = "Filters",
}: {
  children: ReactNode;
  onReset?: () => void;
  className?: string;
  label?: string;
}) {
  return (
    <form
      role="search"
      aria-label={label}
      onSubmit={(e: FormEvent) => e.preventDefault()}
      className={cn("flex flex-wrap items-end gap-3 rounded-lg border bg-surface p-3", className)}
    >
      {children}
      {onReset ? (
        <Button icon="filter" variant="ghost" size="sm" onClick={onReset}>
          Reset filters
        </Button>
      ) : null}
    </form>
  );
}
