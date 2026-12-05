"use client";

import { format, isValid, parseISO } from "date-fns";
import { useState } from "react";
import { Icon } from "@/design-system/icons";
import { Button } from "./button";
import { Calendar } from "./calendar";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/**
 * Business-date picker. Value is a local date string `YYYY-MM-DD` (venue-local
 * business date, no timezone conversion), matching the API contract.
 */
export function DatePicker({
  value,
  onChange,
  placeholder = "Pick a date",
  id,
  invalid,
  disabled,
  "aria-describedby": describedBy,
}: {
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
  "aria-describedby"?: string;
}) {
  const [open, setOpen] = useState(false);
  const parsed = value ? parseISO(value) : undefined;
  const selected = parsed && isValid(parsed) ? parsed : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="secondary"
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="w-full justify-between font-normal"
        >
          {selected ? format(selected, "d MMM yyyy") : <span className="text-foreground-subtle">{placeholder}</span>}
          <Icon name="calendar" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(d) => {
            if (d) {
              onChange(format(d, "yyyy-MM-dd"));
              setOpen(false);
            }
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
