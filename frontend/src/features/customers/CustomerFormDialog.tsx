"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ApiError, describeError } from "@/lib/api";
import type { Customer } from "@/lib/api/schemas";
import { useResourceMutations } from "@/lib/query/hooks";
import { customerFormSchema, toCustomerPayload, type CustomerFormValues } from "./customer-form";

/** Create or edit a customer. New customers get the default free plan from the server. */
export function CustomerFormDialog({
  open,
  onOpenChange,
  customer,
  onSaved,
  initial,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customer?: Customer;
  onSaved: (saved: Customer) => void;
  /** Pre-filled values for a new customer, e.g. what staff already typed into a search box. */
  initial?: { name?: string; phone?: string };
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={customer ? "Edit customer" : "New customer"}
        description={customer ? "The customer ID stays the same." : "A stable customer ID and the default free plan are assigned automatically."}
      >
        <CustomerForm customer={customer} onSaved={onSaved} initial={initial} />
      </DialogContent>
    </Dialog>
  );
}

function CustomerForm({ customer, onSaved, initial }: { customer?: Customer; onSaved: (c: Customer) => void; initial?: { name?: string; phone?: string } }) {
  const mutations = useResourceMutations("customers");
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<CustomerFormValues>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: { name: customer?.name ?? initial?.name ?? "", phone: customer?.phone ?? initial?.phone ?? "", email: customer?.email ?? "" },
  });
  const { errors } = form.formState;
  const pending = mutations.create.isPending || mutations.update.isPending;

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    const payload = toCustomerPayload(values);
    try {
      const saved = customer
        ? await mutations.update.mutateAsync({ id: customer.id, patch: payload, expectedVersion: customer.version })
        : await mutations.create.mutateAsync(payload);
      onSaved(saved);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [field, msgs] of Object.entries(e.fieldErrors)) {
          if (field === "name" || field === "phone" || field === "email") form.setError(field, { message: msgs[0] });
        }
      }
      setFormError(describeError(e).message);
    }
  });

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4 pt-4" aria-label={customer ? "Edit customer" : "New customer"}>
      {formError ? (
        <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
          {formError}
        </p>
      ) : null}
      <FormField label="Name" error={errors.name?.message} required>
        <Input autoComplete="off" {...form.register("name")} />
      </FormField>
      <FormField label="Phone" error={errors.phone?.message} required>
        <Input type="tel" autoComplete="off" {...form.register("phone")} />
      </FormField>
      <FormField label="Email" error={errors.email?.message}>
        <Input type="email" autoComplete="off" {...form.register("email")} />
      </FormField>
      <DialogFooter>
        <Button icon="save" type="submit" loading={pending}>
          {customer ? "Save changes" : "Create customer"}
        </Button>
      </DialogFooter>
    </form>
  );
}
