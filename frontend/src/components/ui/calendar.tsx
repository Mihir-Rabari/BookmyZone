"use client";

import { DayPicker, type DayPickerProps } from "react-day-picker";
import { Icon } from "@/design-system/icons";
import { cn } from "@/lib/utils";

/** Themed month calendar (react-day-picker). Use DatePicker for forms. */
export function Calendar({ className, classNames, ...props }: DayPickerProps) {
  return (
    <DayPicker
      showOutsideDays
      className={cn("p-2", className)}
      classNames={{
        months: "flex flex-col gap-4",
        month: "flex flex-col gap-3",
        month_caption: "flex h-9 items-center justify-center text-sm font-medium",
        nav: "absolute inset-x-2 top-2 flex items-center justify-between",
        button_previous: "inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-surface-muted",
        button_next: "inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-surface-muted",
        month_grid: "border-collapse",
        weekday: "h-8 w-9 text-xs font-medium text-foreground-muted",
        day: "h-9 w-9 p-0 text-center text-sm",
        day_button: "h-9 w-9 rounded-md hover:bg-surface-muted",
        selected: "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button:hover]:bg-primary-hover",
        today: "font-semibold underline",
        outside: "text-foreground-subtle",
        disabled: "opacity-40",
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) => (
          <Icon name={orientation === "left" ? "chevronLeft" : "chevronRight"} />
        ),
      }}
      {...props}
    />
  );
}
