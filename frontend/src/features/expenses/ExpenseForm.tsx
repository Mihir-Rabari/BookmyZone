"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { ApiError, describeError } from "@/lib/api";
import { useResourceMutations } from "@/lib/query/hooks";
import { parseMajorToMinor } from "../payments/lib";

export const EXPENSE_CATEGORIES = [
  { value: "utilities", label: "Utilities" },
  { value: "supplies", label: "Supplies" },
  { value: "maintenance", label: "Maintenance" },
  { value: "salaries", label: "Salaries" },
  { value: "rent", label: "Rent" },
  { value: "other", label: "Other" },
];

const schema = z.object({
  category: z.string().min(1, "Choose a category"),
  amount: z.string().refine((v) => parseMajorToMinor(v) !== null, "Enter an amount greater than zero, with at most 2 decimals"),
  method: z.enum(["cash", "upi", "razorpay"], { message: "Choose how it was paid" }),
  incurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date of the expense"),
  note: z.string().max(200, "Keep the receipt reference under 200 characters"),
});
type Values = z.infer<typeof schema>;

export function ExpenseFormDialog({ open, onOpenChange, today }: { open: boolean; onOpenChange: (o: boolean) => void; today: string }) {
  const { toast } = useToast();
  const { create } = useResourceMutations("expenses");
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { category: "", amount: "", method: "cash", incurredOn: today, note: "" },
  });
  const { errors } = form.formState;
  const category = useWatch({ control: form.control, name: "category" });
  const incurredOn = useWatch({ control: form.control, name: "incurredOn" });
  const method = useWatch({ control: form.control, name: "method" });

  const onSubmit = form.handleSubmit(async (v) => {
    setFormError(null);
    try {
      await create.mutateAsync({
        category: v.category,
        amountMinor: parseMajorToMinor(v.amount)!,
        method: v.method,
        incurredOn: v.incurredOn,
        note: v.note.trim() || null,
      });
      toast({ tone: "success", title: "Expense recorded" });
      form.reset({ category: "", amount: "", method: "cash", incurredOn: today, note: "" });
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        const map: Record<string, keyof Values> = { category: "category", method: "method", amountMinor: "amount", amount: "amount", incurredOn: "incurredOn", note: "note" };
        for (const [field, msgs] of Object.entries(e.fieldErrors)) if (map[field]) form.setError(map[field], { message: msgs[0] });
      }
      setFormError(describeError(e).message);
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Record expense" description="Expenses are append-only. A mistaken entry is reversed, never deleted.">
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          {formError ? (
            <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{formError}</p>
          ) : null}
          <FormField label="Category" error={errors.category?.message} required>
            <Select options={EXPENSE_CATEGORIES} value={category || undefined} onValueChange={(v) => form.setValue("category", v, { shouldValidate: true })} placeholder="Choose a category" />
          </FormField>
          <FormField label="Amount" error={errors.amount?.message} help="In rupees, for example 1250.50" required>
            <Input inputMode="decimal" autoComplete="off" {...form.register("amount")} />
          </FormField>
          <FormField label="Paid with" error={errors.method?.message} required>
            <Select
              options={[{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "razorpay", label: "Razorpay" }]}
              value={method}
              onValueChange={(v) => form.setValue("method", v as Values["method"], { shouldValidate: true })}
            />
          </FormField>
          <FormField label="Date" error={errors.incurredOn?.message} required>
            <DatePicker value={incurredOn} onChange={(v) => form.setValue("incurredOn", v, { shouldValidate: true })} />
          </FormField>
          <FormField label="Receipt reference" error={errors.note?.message}>
            <Textarea rows={2} {...form.register("note")} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button icon="close" variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button icon="save" type="submit" loading={create.isPending}>Save expense</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
