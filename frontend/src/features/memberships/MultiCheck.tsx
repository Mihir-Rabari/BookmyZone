"use client";

import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

export interface CheckOption {
  value: string;
  label: string;
}

/** Group of checkboxes bound to a list of ids. Empty selection is meaningful to the caller (for example "any"). */
export function MultiCheck({
  legend,
  options,
  value,
  onChange,
  emptyHint,
  error,
}: {
  legend: string;
  options: readonly CheckOption[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  emptyHint?: string;
  error?: string;
}) {
  const base = useId();
  return (
    <fieldset className="flex flex-col gap-1.5" aria-describedby={error ? `${base}-err` : undefined}>
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {options.length === 0 ? (
        <p className="text-xs text-foreground-muted">{emptyHint ?? "No options available."}</p>
      ) : (
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {options.map((o) => {
            const id = `${base}-${o.value}`;
            const checked = value.includes(o.value);
            return (
              <div key={o.value} className="flex items-center gap-2">
                <Checkbox
                  id={id}
                  checked={checked}
                  onCheckedChange={(c) => onChange(c === true ? [...value, o.value] : value.filter((x) => x !== o.value))}
                />
                <Label htmlFor={id} className="font-normal">
                  {o.label}
                </Label>
              </div>
            );
          })}
        </div>
      )}
      {error ? (
        <p id={`${base}-err`} role="alert" className="text-xs text-tone-danger-fg">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
