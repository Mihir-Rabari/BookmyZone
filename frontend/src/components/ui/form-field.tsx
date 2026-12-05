import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";
import { Label } from "./label";

/**
 * Label + control + help/error wiring. The child control receives id,
 * aria-invalid and aria-describedby. Works with Input, Textarea, Select.
 */
export function FormField({
  label,
  error,
  help,
  required,
  children,
}: {
  label: string;
  error?: string;
  help?: string;
  required?: boolean;
  children: ReactElement<{ id?: string; "aria-invalid"?: boolean; "aria-describedby"?: string; invalid?: boolean }>;
}) {
  const id = useId();
  const helpId = `${id}-help`;
  const errId = `${id}-error`;
  const describedBy = [error ? errId : null, help ? helpId : null].filter(Boolean).join(" ") || undefined;
  const control: ReactNode = isValidElement(children)
    ? cloneElement(children, {
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": describedBy,
      })
    : children;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </Label>
      {control}
      {help ? (
        <p id={helpId} className="text-xs text-foreground-muted">
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={errId} role="alert" className="text-xs text-tone-danger-fg">
          {error}
        </p>
      ) : null}
    </div>
  );
}
