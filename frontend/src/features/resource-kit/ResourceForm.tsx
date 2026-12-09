"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ApiError, describeError } from "@/lib/api";
import { buildSchema, initialValues, type FieldDef, type FormValues } from "./fields";

/**
 * Form generated from FieldDefs. Server field errors are mapped onto fields; any other
 * failure shows as an alert and the user's input is kept.
 */
export function ResourceForm({
  fields,
  entity,
  initial,
  submitLabel,
  extraValidate,
  onSubmit,
  onCancel,
  children,
}: {
  fields: readonly FieldDef[];
  entity?: Record<string, unknown>;
  /** Starting values for a new record (for example a checked "Online and bookable"). Ignored when editing. */
  initial?: Record<string, unknown>;
  submitLabel: string;
  /** Cross-field or data-dependent validation. Return a map of field name to message. */
  extraValidate?: (values: FormValues) => Promise<Record<string, string> | null> | Record<string, string> | null;
  onSubmit: (values: FormValues) => Promise<void>;
  onCancel: () => void;
  /** Extra content rendered above the buttons (conflict previews). */
  children?: (values: FormValues) => React.ReactNode;
}) {
  const editing = Boolean(entity);
  const visible = useMemo(() => fields.filter((f) => !(editing && f.createOnly)), [fields, editing]);
  const schema = useMemo(() => buildSchema(visible), [visible]);
  const form = useForm<FormValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: initialValues(visible, entity ?? initial),
  });
  const [formError, setFormError] = useState<string | null>(null);
  const { errors, isSubmitting } = form.formState;
  const watched = useWatch({ control: form.control }) as FormValues;

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    const extra = await extraValidate?.(values);
    if (extra && Object.keys(extra).length > 0) {
      for (const [k, message] of Object.entries(extra)) form.setError(k, { message });
      return;
    }
    try {
      await onSubmit(values);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [field, msgs] of Object.entries(e.fieldErrors)) {
          if (visible.some((f) => f.name === field)) form.setError(field, { message: msgs[0] });
        }
      }
      setFormError(describeError(e).message);
    }
  });

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {formError ? (
        <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
          {formError}
        </p>
      ) : null}
      {visible.filter((f) => !f.showWhen || f.showWhen(watched)).map((f) => {
        const error = errors[f.name]?.message as string | undefined;
        if (f.kind === "checkbox") {
          return (
            <Controller
              key={f.name}
              control={form.control}
              name={f.name}
              render={({ field }) => (
                <div className="flex items-center gap-2">
                  <Checkbox id={`f-${f.name}`} checked={Boolean(field.value)} onCheckedChange={(c) => field.onChange(c === true)} />
                  <Label htmlFor={`f-${f.name}`}>{f.label}</Label>
                  {f.help ? <span className="text-xs text-foreground-muted">{f.help}</span> : null}
                </div>
              )}
            />
          );
        }
        if (f.kind === "multiselect") {
          return (
            <Controller
              key={f.name}
              control={form.control}
              name={f.name}
              render={({ field }) => {
                const selected = (field.value as string[]) ?? [];
                return (
                  <fieldset className="flex flex-col gap-2" aria-describedby={error ? `err-${f.name}` : undefined}>
                    <legend className="text-sm font-medium">
                      {f.label}
                      {f.required ? <span aria-hidden="true"> *</span> : null}
                    </legend>
                    {f.options?.length ? (
                      f.options.map((o) => (
                        <div key={o.value} className="flex items-center gap-2">
                          <Checkbox
                            id={`f-${f.name}-${o.value}`}
                            checked={selected.includes(o.value)}
                            onCheckedChange={(c) => field.onChange(c === true ? [...selected, o.value] : selected.filter((s) => s !== o.value))}
                          />
                          <Label htmlFor={`f-${f.name}-${o.value}`}>{o.label}</Label>
                        </div>
                      ))
                    ) : (
                      <p className="text-sm text-foreground-muted">No options available yet.</p>
                    )}
                    {f.help ? <p className="text-xs text-foreground-muted">{f.help}</p> : null}
                    {error ? (
                      <p id={`err-${f.name}`} role="alert" className="text-xs text-tone-danger-fg">
                        {error}
                      </p>
                    ) : null}
                  </fieldset>
                );
              }}
            />
          );
        }
        if (f.kind === "select") {
          return (
            <Controller
              key={f.name}
              control={form.control}
              name={f.name}
              render={({ field }) => (
                <FormField label={f.label} error={error} help={f.help} required={f.required}>
                  <Select
                    options={f.options ?? []}
                    value={(field.value as string) || ""}
                    onValueChange={field.onChange}
                    placeholder={f.placeholder ?? `Select ${f.label.toLowerCase()}`}
                  />
                </FormField>
              )}
            />
          );
        }
        return (
          <FormField key={f.name} label={f.label} error={error} help={f.help} required={f.required}>
            {f.kind === "textarea" ? (
              <Textarea {...form.register(f.name)} placeholder={f.placeholder} />
            ) : (
              <Input
                {...form.register(f.name)}
                type={f.kind === "date" ? "date" : f.kind === "datetime" ? "datetime-local" : "text"}
                inputMode={f.kind === "integer" ? "numeric" : f.kind === "money" ? "decimal" : undefined}
                placeholder={f.placeholder}
              />
            )}
          </FormField>
        );
      })}
      {children?.(watched)}
      <DialogFooter>
        <Button icon="close" type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button icon="save" type="submit" loading={isSubmitting}>
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
