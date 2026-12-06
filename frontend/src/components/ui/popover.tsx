"use client";

import { Popover as RPopover } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Popover = RPopover.Root;
export const PopoverTrigger = RPopover.Trigger;
export function PopoverContent({ className, ...props }: ComponentProps<typeof RPopover.Content>) {
  return (
    <RPopover.Portal>
      <RPopover.Content
        sideOffset={4}
        className={cn(
          "bmz-pop z-50 rounded-md border bg-surface p-2 text-foreground shadow-[var(--cmp-popover-shadow)]",
          className,
        )}
        {...props}
      />
    </RPopover.Portal>
  );
}
