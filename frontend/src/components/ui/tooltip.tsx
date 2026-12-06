"use client";

import { Tooltip as RTooltip } from "radix-ui";
import type { ReactNode } from "react";

export const TooltipProvider = RTooltip.Provider;

/** Keyboard-accessible tooltip. Never put essential information only in a tooltip. */
export function Tooltip({ content, children }: { content: string; children: ReactNode }) {
  return (
    <RTooltip.Root>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content
          sideOffset={6}
          className="bmz-pop z-50 rounded-md bg-foreground px-2 py-1 text-xs text-background"
        >
          {content}
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  );
}
