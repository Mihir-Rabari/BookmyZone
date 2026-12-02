"use client";

import { Checkbox as RCheckbox } from "radix-ui";
import type { ComponentProps } from "react";
import { Icon } from "@/design-system/icons";
import { cn } from "@/lib/utils";

export function Checkbox({ className, ...props }: ComponentProps<typeof RCheckbox.Root>) {
  return (
    <RCheckbox.Root
      className={cn(
        "flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border border-border-strong bg-surface",
        "data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <RCheckbox.Indicator>
        <Icon name="check" />
      </RCheckbox.Indicator>
    </RCheckbox.Root>
  );
}
