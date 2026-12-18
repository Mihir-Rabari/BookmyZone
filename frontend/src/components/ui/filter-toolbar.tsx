"use client";

import type { ReactNode } from "react";
import { Icon } from "@/design-system/icons";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Select, type SelectOption } from "./select";

/**
 * FilterSelect: a compact select with its label inside the control ("Status  All statuses"), 36px tall.
 * The label is also the accessible name. Use inside FilterToolbar.
 */
export function FilterSelect({
  label,
  value,
  options,
  onValueChange,
  className,
}: {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onValueChange: (v: string) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <Select aria-label={label} value={value} options={options} onValueChange={onValueChange} className="h-9 w-auto min-w-36 text-body" />
    </div>
  );
}

/**
 * FilterToolbar: ONE compact row replacing the tall filter card.
 * Order: [search] [FilterSelect chips...] [More filters popover] [Reset filters].
 * - `children`: the primary chips (2-3 at most).
 * - `more`: secondary filters (dates, amounts...) rendered in a popover; `moreActive` shows a count dot on the button.
 * - `onReset` + `dirty`: Reset appears only when something is filtered.
 * - `search`: omit when the list has no text search.
 * Keep filter state in the URL with useUrlState.
 */
export function FilterToolbar({
  search,
  children,
  more,
  moreActive = 0,
  onReset,
  dirty = true,
  trailing,
  label = "Filters",
  className,
}: {
  search?: { value: string; onChange: (v: string) => void; placeholder?: string };
  children?: ReactNode;
  more?: ReactNode;
  moreActive?: number;
  onReset?: () => void;
  dirty?: boolean;
  trailing?: ReactNode;
  label?: string;
  className?: string;
}) {
  return (
    <div role="search" aria-label={label} className={cn("flex flex-wrap items-center gap-2 rounded-xl border bg-surface p-2.5", className)}>
      {search ? (
        <div className="relative min-w-52 flex-1 sm:max-w-xs">
          <Icon name="search" size="inline" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-subtle" />
          <input
            type="search"
            aria-label={search.placeholder ?? "Search"}
            value={search.value}
            placeholder={search.placeholder ?? "Search"}
            onChange={(e) => search.onChange(e.target.value)}
            className="bmz-field h-9 w-full rounded-[var(--cmp-input-radius)] border bg-surface pl-9 pr-3 text-body placeholder:text-foreground-subtle"
          />
        </div>
      ) : null}
      {children}
      {more ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button icon="filter" variant="secondary" size="sm" className="h-9">
              More filters
              {moreActive > 0 ? <span aria-label={`${moreActive} active`} className="ml-1 inline-flex size-5 items-center justify-center rounded-full bg-primary text-caption text-primary-foreground">{moreActive}</span> : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="flex w-72 flex-col gap-3 p-4">
            {more}
          </PopoverContent>
        </Popover>
      ) : null}
      {onReset && dirty ? (
        <Button icon="restore" variant="ghost" size="sm" className="h-9 text-foreground-muted" onClick={onReset}>
          Reset filters
        </Button>
      ) : null}
      {trailing ? <div className="flex items-center gap-2 lg:ml-auto">{trailing}</div> : null}
    </div>
  );
}
