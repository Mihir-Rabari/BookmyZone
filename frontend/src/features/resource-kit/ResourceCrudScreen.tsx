"use client";

import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { useState, type ReactNode } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FilterBar } from "@/components/ui/filter-bar";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ForbiddenState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { Icon } from "@/design-system/icons";
import { ApiError, describeError } from "@/lib/api";
import type { ResourceKind, ResourceOf } from "@/lib/api/schemas";
import { useSession } from "@/lib/auth/session";
import { useResourceList, useResourceMutations } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { toPayload, type FieldDef, type FormValues } from "./fields";
import { ResourceForm } from "./ResourceForm";
import { useImpactContext, type Impact, type ImpactContext } from "./usage";

type Row = { id: string; version: number; name: string; status: "active" | "archived" };

export interface ResourceCrudConfig<K extends ResourceKind, L> {
  /** Registry path, e.g. "/stations". */
  path: string;
  kind: K;
  /** Singular noun for messages, e.g. "station". */
  noun: string;
  /** Lookup data used by fields and columns (other resources). */
  useLookups: () => { data: L; loading: boolean; error: unknown };
  fields: (lookups: L) => FieldDef[];
  columns: (lookups: L) => ColumnDef<ResourceOf<K>, unknown>[];
  /** Data-dependent validation such as invalid stock reduction. Return field errors. */
  validate?: (values: FormValues, ctx: ImpactContext, entity?: ResourceOf<K>) => Promise<Record<string, string> | null> | Record<string, string> | null;
  /** Preview of what archiving would affect. */
  archiveImpact?: (entity: ResourceOf<K>, ctx: ImpactContext, lookups: L) => Promise<Impact>;
  /** Extra defaults when creating. */
  defaults?: Record<string, unknown>;
  /** Live content inside the form (for example a conflict preview). */
  formExtra?: (values: FormValues, lookups: L) => ReactNode;
  /** Values for form-only (`local`) fields when editing, derived from other resources. */
  entityValues?: (entity: ResourceOf<K>, lookups: L) => Record<string, unknown>;
  /** Runs after a successful create or update, for changes to other resources that the form also edits. */
  afterSave?: (args: { saved: ResourceOf<K>; values: FormValues; lookups: L }) => Promise<void>;
  /** Render inside another screen (a tab): no page frame and no permission gate. */
  embedded?: boolean;
  /** Accessible name suffix when several lists share a screen. */
  listLabel?: string;
}

const PAGE = 25;

export function ResourceCrudScreen<K extends ResourceKind, L>(cfg: ResourceCrudConfig<K, L>) {
  const { can } = useSession();
  if (!cfg.embedded && !can("resources.manage")) {
    return (
      <ScreenFrame path={cfg.path}>
        <ForbiddenState />
      </ScreenFrame>
    );
  }
  return <Inner {...cfg} />;
}

function Inner<K extends ResourceKind, L>(cfg: ResourceCrudConfig<K, L>) {
  const { kind, noun } = cfg;
  const toast = useToast();
  const [filters, setFilters, resetFilters] = useUrlState({ status: "active", q: "" });
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const list = useResourceList(kind, {
    status: filters.status === "all" ? undefined : filters.status,
    q: filters.q || undefined,
    limit: PAGE,
    cursor,
  });
  const lookups = cfg.useLookups();
  const m = useResourceMutations(kind);
  const loadImpact = useImpactContext();
  const [editing, setEditing] = useState<ResourceOf<K> | "new" | null>(null);
  const [archiving, setArchiving] = useState<ResourceOf<K> | null>(null);

  const fields: FieldDef[] = [{ name: "name", label: "Name", kind: "text", required: true }, ...cfg.fields(lookups.data)];
  const entity = editing && editing !== "new" ? editing : undefined;

  const submit = async (values: FormValues) => {
    const payload = toPayload(fields, values, Boolean(entity));
    let saved: ResourceOf<K>;
    if (entity) {
      const e = entity as unknown as Row;
      saved = (await m.update.mutateAsync({ id: e.id, patch: payload, expectedVersion: e.version })) as ResourceOf<K>;
      toast.toast({ title: `${noun[0].toUpperCase()}${noun.slice(1)} updated`, tone: "success" });
    } else {
      saved = (await m.create.mutateAsync({ ...cfg.defaults, ...payload })) as ResourceOf<K>;
      toast.toast({ title: `${noun[0].toUpperCase()}${noun.slice(1)} created`, tone: "success" });
    }
    if (cfg.afterSave) await cfg.afterSave({ saved, values, lookups: lookups.data });
    setEditing(null);
  };

  const restore = async (row: Row) => {
    try {
      await m.restore.mutateAsync({ id: row.id, expectedVersion: row.version });
      toast.toast({ title: `${row.name} restored`, tone: "success" });
    } catch (e) {
      toast.toast({ title: "Could not restore", description: describeError(e).message, tone: "danger" });
    }
  };

  const columns: ColumnDef<ResourceOf<K>, unknown>[] = [
    { id: "name", header: "Name", accessorFn: (r) => (r as unknown as Row).name, cell: ({ row }) => <span className="font-medium">{(row.original as unknown as Row).name}</span> },
    ...cfg.columns(lookups.data),
    {
      id: "status",
      header: "Status",
      accessorFn: (r) => (r as unknown as Row).status,
      cell: ({ row }) => {
        const s = (row.original as unknown as Row).status;
        return s === "active" ? (
          <Badge tone="success"><Icon name="success" className="h-3.5 w-3.5" />Active</Badge>
        ) : (
          <Badge tone="neutral"><Icon name="archive" className="h-3.5 w-3.5" />Archived</Badge>
        );
      },
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      enableSorting: false,
      cell: ({ row }) => {
        const r = row.original as unknown as Row;
        return (
          <div className="flex justify-end gap-2">
            {r.status === "active" ? (
              <>
                <Button icon="edit" size="sm" variant="secondary" onClick={() => setEditing(row.original)} aria-label={`Edit ${r.name}`}>Edit</Button>
                <Button icon="archive" size="sm" variant="ghost" onClick={() => setArchiving(row.original)} aria-label={`Archive ${r.name}`}>Archive</Button>
              </>
            ) : (
              <Button icon="restore" size="sm" variant="secondary" loading={m.restore.isPending && m.restore.variables?.id === r.id} onClick={() => restore(r)} aria-label={`Restore ${r.name}`}>Restore</Button>
            )}
          </div>
        );
      },
    },
  ];

  const title = cfg.listLabel ?? `${noun[0].toUpperCase()}${noun.slice(1)}`;
  const newButton = (
    <Button icon="add" onClick={() => setEditing("new")} disabled={lookups.loading || Boolean(lookups.error)}>
      New {noun}
    </Button>
  );
  const frame = (children: ReactNode) =>
    cfg.embedded ? (
      <>
        <div className="mb-3 flex justify-end">{newButton}</div>
        {children}
      </>
    ) : (
      <ScreenFrame path={cfg.path} actions={newButton}>
        {children}
      </ScreenFrame>
    );
  return frame(
    <>
      <div className="flex flex-col gap-4">
        <FilterBar
          label={`${title} filters`}
          onReset={() => {
            resetFilters();
            setCursors([]);
          }}
        >
          <FormField label="Search">
            <Input
              type="search"
              value={filters.q}
              onChange={(e) => {
                setCursors([]);
                setFilters({ q: e.target.value });
              }}
              placeholder={`Search ${noun}s by name`}
            />
          </FormField>
          <FormField label="Status">
            <Select
              options={[
                { value: "active", label: "Active" },
                { value: "archived", label: "Archived" },
                { value: "all", label: "All" },
              ]}
              value={filters.status}
              onValueChange={(v) => {
                setCursors([]);
                setFilters({ status: v });
              }}
            />
          </FormField>
        </FilterBar>
        <DataTable
          caption={`${title} list`}
          columns={columns}
          data={list.data?.items ?? []}
          getRowId={(r) => (r as unknown as Row).id}
          loading={list.isPending}
          error={list.error ?? lookups.error}
          onRetry={() => void list.refetch()}
          emptyTitle={filters.q || filters.status !== "active" ? `No ${noun}s match these filters` : `No ${noun}s yet`}
          emptyDescription={filters.q || filters.status !== "active" ? "Reset the filters to see everything." : `Create the first ${noun} to get started.`}
          pagination={{
            hasNext: Boolean(list.data?.nextCursor),
            hasPrevious: cursors.length > 0,
            onNext: () => list.data?.nextCursor && setCursors((c) => [...c, list.data!.nextCursor!]),
            onPrevious: () => setCursors((c) => c.slice(0, -1)),
          }}
        />
      </div>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        {editing !== null ? (
          <DialogContent title={entity ? `Edit ${noun}` : `New ${noun}`} description={entity ? undefined : `Fill in the details for the new ${noun}.`}>
            <ResourceForm
              key={entity ? (entity as unknown as Row).id : "new"}
              fields={fields}
              entity={entity ? { ...(entity as unknown as Record<string, unknown>), ...cfg.entityValues?.(entity, lookups.data) } : undefined}
              initial={cfg.defaults}
              submitLabel={entity ? "Save changes" : `Create ${noun}`}
              extraValidate={cfg.validate ? async (v) => cfg.validate!(v, await loadImpact(), entity) : undefined}
              onSubmit={submit}
              onCancel={() => setEditing(null)}
            >
              {cfg.formExtra ? (v) => cfg.formExtra!(v, lookups.data) : undefined}
            </ResourceForm>
          </DialogContent>
        ) : null}
      </Dialog>

      {archiving ? (
        <ArchiveDialog
          noun={noun}
          entity={archiving as unknown as Row}
          impact={async () => (cfg.archiveImpact ? cfg.archiveImpact(archiving, await loadImpact(), lookups.data) : { blocking: [], warnings: [] })}
          loading={m.archive.isPending}
          onClose={() => setArchiving(null)}
          onConfirm={async () => {
            const e = archiving as unknown as Row;
            try {
              await m.archive.mutateAsync({ id: e.id, expectedVersion: e.version });
              toast.toast({ title: `${e.name} archived`, tone: "success" });
              setArchiving(null);
            } catch (err) {
              toast.toast({ title: "Could not archive", description: describeError(err).message, tone: "danger" });
              if (err instanceof ApiError && err.code === "VERSION_CONFLICT") setArchiving(null);
            }
          }}
        />
      ) : null}
    </>,
  );
}

function ArchiveDialog({
  noun,
  entity,
  impact,
  loading,
  onClose,
  onConfirm,
}: {
  noun: string;
  entity: Row;
  impact: () => Promise<Impact>;
  loading: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const q = useQuery({ queryKey: ["archive-impact", noun, entity.id, entity.version], queryFn: impact, gcTime: 0, retry: false });
  const blocked = (q.data?.blocking.length ?? 0) > 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Archive ${entity.name}?`}
        description={`Archived ${noun}s cannot be booked or edited. History is kept and you can restore it later.`}
      >
        {q.isPending ? (
          <p role="status" className="text-sm text-foreground-muted">Checking what this affects</p>
        ) : q.error ? (
          <p role="alert" className="text-sm text-tone-danger-fg">Could not check the impact: {describeError(q.error).message}</p>
        ) : (
          <div className="flex flex-col gap-3" data-testid="archive-impact">
            {q.data.blocking.length > 0 ? (
              <div role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
                <p className="font-medium">This cannot be archived yet</p>
                <ul className="ml-4 list-disc">{q.data.blocking.map((b) => <li key={b}>{b}</li>)}</ul>
              </div>
            ) : null}
            {q.data.warnings.length > 0 ? (
              <div className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">
                <p className="font-medium">Please note</p>
                <ul className="ml-4 list-disc">{q.data.warnings.map((b) => <li key={b}>{b}</li>)}</ul>
              </div>
            ) : null}
            {!blocked && q.data.warnings.length === 0 ? <p className="text-sm text-foreground-muted">No upcoming bookings or dependent records are affected.</p> : null}
          </div>
        )}
        <DialogFooter>
          <Button icon="close" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button icon="archive" variant="destructive" loading={loading} disabled={q.isPending || Boolean(q.error) || blocked} onClick={onConfirm}>
            Archive {noun}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
