"use client";

import { Select as RSelect } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { Icon } from "@/design-system/icons";
import { cn } from "@/lib/utils";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  options: readonly SelectOption[];
  value?: string;
  onValueChange?: (v: string) => void;
  placeholder?: string;
  id?: string;
  name?: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
}

/** Option-driven Select. Radix forbids empty-string item values; use a sentinel like "all". */
export function Select({
  options,
  placeholder,
  className,
  invalid,
  id,
  disabled,
  name,
  value,
  onValueChange,
  ...aria
}: SelectProps) {
  return (
    <RSelect.Root value={value} onValueChange={onValueChange} name={name} disabled={disabled}>
      <RSelect.Trigger
        id={id}
        aria-invalid={invalid || undefined}
        className={cn(
          "bmz-field inline-flex h-[var(--cmp-input-height)] w-full items-center justify-between gap-2 rounded-[var(--cmp-input-radius)] border bg-surface px-3 text-sm",
          "data-[placeholder]:text-foreground-subtle disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger",
          className,
        )}
        {...aria}
      >
        <RSelect.Value placeholder={placeholder}>
          {options.find((o) => o.value === value)?.label}
        </RSelect.Value>
        <RSelect.Icon>
          <Icon name="chevronDown" />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content
          position="popper"
          sideOffset={4}
          className="bmz-pop z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border bg-surface text-foreground shadow-[var(--cmp-popover-shadow)]"
        >
          <RSelect.Viewport className="p-1">
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </SelectItem>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  );
}

function SelectItem({
  children,
  ...props
}: ComponentProps<typeof RSelect.Item> & { children: ReactNode }) {
  return (
    <RSelect.Item
      className="flex h-9 cursor-pointer select-none items-center gap-2 rounded-sm px-2 text-sm outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-muted"
      {...props}
    >
      <RSelect.ItemText>{children}</RSelect.ItemText>
      <RSelect.ItemIndicator className="ml-auto">
        <Icon name="check" />
      </RSelect.ItemIndicator>
    </RSelect.Item>
  );
}
