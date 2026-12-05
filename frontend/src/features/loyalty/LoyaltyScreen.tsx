"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState, type ReactNode } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Controller, useForm } from "react-hook-form";
import { PendingPolicyNotice } from "@/components/feedback/pending-policy-notice";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { Icon } from "@/design-system/icons";
import { ApiError, describeError } from "@/lib/api";
import type { LoyaltyProgram } from "@/lib/api/schemas";
import { formatDuration } from "@/lib/formatting";
import { useResourceList, useResourceMutations } from "@/lib/query/hooks";
import { RewardsPanel } from "../customers/RewardsPanel";
import { useCursorPages } from "../customers/use-cursor-pages";
import { MultiCheck } from "../memberships/MultiCheck";
import { emptyProgram, programFormSchema, programToForm, toProgramPayload, type ProgramFormValues } from "./program-form";

export function LoyaltyScreen({ embedded }: { embedded?: boolean } = {}) {
  const { toast } = useToast();
  const pages = useCursorPages();
  const list = useResourceList("loyalty-programs", { cursor: pages.cursor, limit: 25 });
  const games = useResourceList("games", { status: "active", limit: 100 });
  const mutations = useResourceMutations("loyalty-programs");
  const [editing, setEditing] = useState<LoyaltyProgram | "new" | null>(null);
  const [archiving, setArchiving] = useState<LoyaltyProgram | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const gameNames = new Map((games.data?.items ?? []).map((g) => [g.id, g.name]));

  const restore = async (p: LoyaltyProgram) => {
    setActionError(null);
    try {
      await mutations.restore.mutateAsync({ id: p.id, expectedVersion: p.version });
      toast({ title: `${p.name} restored`, tone: "success" });
    } catch (e) {
      setActionError(describeError(e).message);
    }
  };

  const columns: ColumnDef<LoyaltyProgram, unknown>[] = [
    { id: "name", header: "Program", cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
    { id: "rule", header: "Earns", cell: ({ row }) => `Pay ${formatDuration(row.original.paidMinutesThreshold)}, earn ${formatDuration(row.original.rewardMinutes)}` },
    { id: "period", header: "Accumulation window", cell: ({ row }) => `${row.original.periodDays} days` },
    { id: "expiry", header: "Reward expiry", cell: ({ row }) => `${row.original.expiryDays} days` },
    {
      id: "coverage",
      header: "Reward covers",
      cell: ({ row }) => {
        const g = row.original.rewardGameIds.map((id) => gameNames.get(id) ?? id);
        const a = row.original.rewardAccessoryIds.length;
        return g.length || a ? [...g, a ? `${a} accessor${a === 1 ? "y" : "ies"}` : ""].filter(Boolean).join(", ") : "Any game and accessory";
      },
    },
    { id: "status", header: "Status", cell: ({ row }) => <Badge tone={row.original.status === "active" ? "success" : "neutral"}>{row.original.status === "active" ? "Active" : "Archived"}</Badge> },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const p = row.original;
        return (
          <span className="flex justify-end gap-1">
            <Button variant="ghost" size="sm" disabled={p.status !== "active"} onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>Edit</Button>
            {p.status === "active" ? (
              <Button variant="ghost" size="sm" onClick={() => setArchiving(p)} aria-label={`Archive ${p.name}`}><Icon name="archive" /> Archive</Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => void restore(p)} aria-label={`Restore ${p.name}`}>Restore</Button>
            )}
          </span>
        );
      },
    },
  ];

  const newButton = <Button onClick={() => setEditing("new")}><Icon name="add" /> New program</Button>;
  const frame = (children: ReactNode) =>
    embedded ? (
      <>
        <div className="mb-3 flex justify-end">{newButton}</div>
        {children}
      </>
    ) : (
      <ScreenFrame path="/loyalty" actions={newButton}>{children}</ScreenFrame>
    );
  return frame(
    <>
      <div className="flex flex-col gap-6">
        <PendingPolicyNotice title="Window anchor and reservation order are pending policy">
          When an accumulation window starts, and which grants are reserved first, are proposed rules awaiting confirmation. Values below are saved as entered and the server applies the approved policy.
        </PendingPolicyNotice>
        {actionError ? <p role="alert" className="text-sm text-tone-danger-fg">{actionError}</p> : null}
        <section aria-labelledby="programs-heading" className="flex flex-col gap-3">
          <h2 id="programs-heading" className="text-base font-semibold">Programs</h2>
          <DataTable
            caption="Loyalty programs"
            columns={columns}
            data={list.data?.items ?? []}
            getRowId={(p) => p.id}
            loading={list.isPending}
            error={list.error}
            onRetry={() => void list.refetch()}
            emptyTitle="No loyalty programs"
            emptyDescription="Create a program so customers earn reward hours from paid play time."
            pagination={pages.pagination(list.data?.nextCursor)}
          />
        </section>
        {embedded ? null : <CustomerProgress />}
      </div>
      <ProgramDialog
        open={editing !== null}
        program={editing === "new" || editing === null ? undefined : editing}
        onOpenChange={(o) => !o && setEditing(null)}
        onSaved={(p) => {
          setEditing(null);
          toast({ title: `${p.name} saved`, tone: "success" });
        }}
      />
      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(o) => !o && setArchiving(null)}
        title={`Archive ${archiving?.name ?? "program"}?`}
        description="No new rewards are earned in this program. Rewards already earned stay valid until they expire."
        confirmLabel="Archive program"
        destructive
        loading={mutations.archive.isPending}
        onConfirm={async () => {
          if (!archiving) return;
          setActionError(null);
          try {
            await mutations.archive.mutateAsync({ id: archiving.id, expectedVersion: archiving.version });
            toast({ title: `${archiving.name} archived`, tone: "success" });
          } catch (e) {
            setActionError(describeError(e).message);
          }
          setArchiving(null);
        }}
      />
    </>,
  );
}

function CustomerProgress() {
  const customers = useResourceList("customers", { status: "active", limit: 100 });
  const [customerId, setCustomerId] = useState("");
  const options = (customers.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }));
  return (
    <section aria-labelledby="progress-heading" className="flex flex-col gap-3">
      <h2 id="progress-heading" className="text-base font-semibold">Customer progress and ledger</h2>
      <div className="max-w-md">
        <FormField label="Customer" help={customers.isError ? describeError(customers.error).message : undefined}>
          <Select options={options} value={customerId} onValueChange={setCustomerId} placeholder={customers.isPending ? "Loading customers" : "Choose a customer"} />
        </FormField>
      </div>
      {customerId ? <RewardsPanel key={customerId} customerId={customerId} /> : (
        <p className="text-sm text-foreground-muted">Choose a customer to see reward balance, progress and the ledger.</p>
      )}
    </section>
  );
}

function ProgramDialog({
  open,
  program,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  program?: LoyaltyProgram;
  onOpenChange: (o: boolean) => void;
  onSaved: (p: LoyaltyProgram) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={program ? "Edit loyalty program" : "New loyalty program"} description="Paid minutes accumulate toward a reward that expires after the configured days." className="max-h-[90vh] overflow-y-auto">
        {open ? <ProgramForm key={program?.id ?? "new"} program={program} onSaved={onSaved} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ProgramForm({ program, onSaved }: { program?: LoyaltyProgram; onSaved: (p: LoyaltyProgram) => void }) {
  const mutations = useResourceMutations("loyalty-programs");
  const games = useResourceList("games", { status: "active", limit: 100 });
  const accessories = useResourceList("accessories", { status: "active", limit: 100 });
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ProgramFormValues>({ resolver: zodResolver(programFormSchema), defaultValues: program ? programToForm(program) : emptyProgram() });
  const { errors } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    const payload = toProgramPayload(values);
    try {
      const saved = program
        ? await mutations.update.mutateAsync({ id: program.id, patch: payload, expectedVersion: program.version })
        : await mutations.create.mutateAsync(payload);
      onSaved(saved);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [field, msgs] of Object.entries(e.fieldErrors)) {
          if (field in values) form.setError(field as keyof ProgramFormValues, { message: msgs[0] });
        }
      }
      setFormError(describeError(e).message);
    }
  });
  const opt = (items?: { id: string; name: string }[]) => (items ?? []).map((i) => ({ value: i.id, label: i.name }));
  return (
    <form onSubmit={submit} noValidate aria-label="Loyalty program" className="flex flex-col gap-4 pt-4">
      {formError ? <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{formError}</p> : null}
      <FormField label="Program name" error={errors.name?.message} required><Input {...form.register("name")} /></FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Paid minutes needed" error={errors.paidMinutesThreshold?.message} help="Paid reserved minutes only. Included and redeemed time never counts." required>
          <Input inputMode="numeric" {...form.register("paidMinutesThreshold")} />
        </FormField>
        <FormField label="Reward minutes earned" error={errors.rewardMinutes?.message} required>
          <Input inputMode="numeric" {...form.register("rewardMinutes")} />
        </FormField>
        <FormField label="Accumulation window (days)" error={errors.periodDays?.message} required>
          <Input inputMode="numeric" {...form.register("periodDays")} />
        </FormField>
        <FormField label="Reward expiry (days)" error={errors.expiryDays?.message} required>
          <Input inputMode="numeric" {...form.register("expiryDays")} />
        </FormField>
      </div>
      <Controller control={form.control} name="rewardGameIds" render={({ field }) => (
        <MultiCheck legend="Reward covers these games" options={opt(games.data?.items)} value={field.value} onChange={field.onChange} emptyHint={games.isPending ? "Loading games" : "No games available."} />
      )} />
      <Controller control={form.control} name="rewardAccessoryIds" render={({ field }) => (
        <MultiCheck legend="Reward covers these accessories" options={opt(accessories.data?.items)} value={field.value} onChange={field.onChange} emptyHint={accessories.isPending ? "Loading accessories" : "No accessories available."} />
      )} />
      <p className="text-xs text-foreground-muted">Select nothing to let the reward cover any game and accessory. Premium access rules still apply.</p>
      <DialogFooter>
        <Button type="submit" loading={mutations.create.isPending || mutations.update.isPending}>{program ? "Save changes" : "Create program"}</Button>
      </DialogFooter>
    </form>
  );
}
