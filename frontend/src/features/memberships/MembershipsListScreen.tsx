"use client";

import Link from "next/link";
import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import { Sheet, SheetContent } from "@/components/ui/dialog";
import { FilterBar } from "@/components/ui/filter-bar";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { useToast } from "@/components/ui/toast";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { describeError } from "@/lib/api";
import type { CustomerMembership, MembershipPlan } from "@/lib/api/schemas";
import { formatDuration, formatMoney } from "@/lib/formatting";
import { useResourceList, useResourceMutations } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { useVenue } from "@/lib/auth/session";
import { useCursorPages } from "../customers/use-cursor-pages";
import { ConfirmMembershipUpiDialog } from "./ConfirmMembershipUpiDialog";
import { autopayVisible, awaitingUtr, isExpiringToday } from "./expiry";
import { useMembershipList } from "./hooks";
import { formatTerm, hasUsage } from "./term";
import { PlanBuilder } from "./PlanBuilder";

const ALL = "all";
const STATUS_OPTIONS = [
  { value: ALL, label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
];

export function MembershipsListScreen() {
  const [url, setUrl, resetUrl] = useUrlState({ tab: "plans", q: "", status: "active" });
  return (
    <ScreenFrame path="/memberships">
      <Tabs value={url.tab === "terms" ? "terms" : "plans"} onValueChange={(tab) => setUrl({ tab })} className="flex flex-col gap-4">
        <TabsList aria-label="Membership views">
          <TabsTrigger value="plans">Plans</TabsTrigger>
          <TabsTrigger value="terms">Customer memberships</TabsTrigger>
        </TabsList>
        <TabsContent value="plans" className="flex flex-col gap-4">
          <PlansTab q={url.q} status={url.status} onFilter={setUrl} onReset={resetUrl} />
        </TabsContent>
        <TabsContent value="terms" className="flex flex-col gap-4">
          <TermsTab />
        </TabsContent>
      </Tabs>
    </ScreenFrame>
  );
}

function PlansTab({
  q,
  status,
  onFilter,
  onReset,
}: {
  q: string;
  status: string;
  onFilter: (p: { q?: string; status?: string }) => void;
  onReset: () => void;
}) {
  const { toast } = useToast();
  const pages = useCursorPages();
  const list = useResourceList("membership-plans", { q: q || undefined, status: status === ALL ? undefined : status, cursor: pages.cursor, limit: 25 });
  const mutations = useResourceMutations("membership-plans");
  const [editing, setEditing] = useState<MembershipPlan | "new" | null>(null);
  const [archiving, setArchiving] = useState<MembershipPlan | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const restore = async (p: MembershipPlan) => {
    setActionError(null);
    try {
      await mutations.restore.mutateAsync({ id: p.id, expectedVersion: p.version });
      toast({ title: `${p.name} restored`, tone: "success" });
    } catch (e) {
      setActionError(describeError(e).message);
    }
  };

  const columns: ColumnDef<MembershipPlan, unknown>[] = [
    { id: "name", header: "Plan", accessorKey: "name", cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
    { id: "price", header: "Price", cell: ({ row }) => formatMoney(row.original.price) },
    { id: "validity", header: "Validity", cell: ({ row }) => (row.original.validityDays === null ? "No end date" : `${row.original.validityDays} days`) },
    { id: "hours", header: "Included", cell: ({ row }) => (row.original.includedMinutes === undefined ? "None" : formatDuration(row.original.includedMinutes)) },
    { id: "rules", header: "Rules", cell: ({ row }) => row.original.ruleCount },
    {
      id: "flags",
      header: "Access",
      cell: ({ row }) => (
        <span className="flex flex-wrap gap-1">
          {row.original.exclusiveAccess ? <Badge tone="accent">Exclusive</Badge> : <Badge>Open</Badge>}
          {row.original.stackable ? <Badge tone="info">Stackable</Badge> : null}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: ({ row }) => <Badge tone={row.original.status === "active" ? "success" : "neutral"}>{row.original.status === "active" ? "Active" : "Archived"}</Badge>,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const p = row.original;
        return (
          <span className="flex justify-end gap-1">
            <Button icon="view" variant="ghost" size="sm" onClick={() => setEditing(p)} aria-label={`${p.status === "active" ? "Edit and preview" : "View"} ${p.name}`}>
              {p.status === "active" ? "Edit and preview" : "View"}
            </Button>
            {p.status === "active" ? (
              <Button icon="archive" variant="ghost" size="sm" onClick={() => setArchiving(p)} aria-label={`Archive ${p.name}`}>
                Archive
              </Button>
            ) : (
              <Button icon="restore" variant="ghost" size="sm" onClick={() => void restore(p)} aria-label={`Restore ${p.name}`}>
                Restore
              </Button>
            )}
          </span>
        );
      },
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterBar label="Plan filters" onReset={() => { pages.reset(); onReset(); }} className="flex-1">
          <FormField label="Search plans">
            <Input value={q} onChange={(e) => { pages.reset(); onFilter({ q: e.target.value }); }} placeholder="Plan name" />
          </FormField>
          <FormField label="Status">
            <Select options={STATUS_OPTIONS} value={status} onValueChange={(v) => { pages.reset(); onFilter({ status: v }); }} />
          </FormField>
        </FilterBar>
        <Button icon="add" onClick={() => setEditing("new")}>
          New plan
        </Button>
      </div>
      {actionError ? <p role="alert" className="text-sm text-tone-danger-fg">{actionError}</p> : null}
      <DataTable
        caption="Membership plans"
        columns={columns}
        data={list.data?.items ?? []}
        getRowId={(p) => p.id}
        loading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        emptyTitle="No membership plans"
        emptyDescription="Create a plan to sell memberships. Every customer already has the default free plan."
        pagination={pages.pagination(list.data?.nextCursor)}
      />
      <Sheet open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <SheetContent
          title={editing === "new" ? "New membership plan" : editing ? `Plan: ${editing.name}` : "Plan"}
          description="Terms, compound rules and an eligibility preview."
          className="max-w-3xl"
        >
          {editing ? (
            <div className="mt-4">
              <PlanBuilder
                key={editing === "new" ? "new" : `${editing.id}-${editing.version}`}
                plan={editing === "new" ? undefined : editing}
                onDone={(saved) => {
                  toast({ title: `${saved.name} saved`, tone: "success" });
                  if (editing === "new") setEditing(null);
                  else setEditing(saved);
                }}
              />
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(o) => !o && setArchiving(null)}
        title={`Archive ${archiving?.name ?? "plan"}?`}
        description="The plan can no longer be sold. Existing customer terms keep running. You can restore it later."
        confirmLabel="Archive plan" confirmIcon="archive"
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
    </>
  );
}

function TermsTab() {
  const venue = useVenue();
  const pages = useCursorPages();
  const [onlyExpiring, setOnlyExpiring] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const list = useMembershipList({ cursor: pages.cursor, limit: 25, expiringWithinDays: onlyExpiring ? 0 : undefined });
  const customers = useResourceList("customers", { limit: 100 });
  const names = new Map((customers.data?.items ?? []).map((c) => [c.id, c.name]));
  const tz = venue?.timezone ?? "UTC";

  const consentCol: ColumnDef<CustomerMembership, unknown> = {
      id: "consent",
      header: "Autopay",
      cell: ({ row }) => (row.original.autopayConsent === "granted" ? "Consent granted" : row.original.autopayConsent === "revoked" ? "Consent revoked" : "No consent"),
    };
  const columns: ColumnDef<CustomerMembership, unknown>[] = [
    {
      id: "customer",
      header: "Customer",
      cell: ({ row }) => (
        <Link className="font-medium text-primary-text underline-offset-4 hover:underline" href={`/customers/${row.original.customerId}`}>
          {names.get(row.original.customerId) ?? row.original.customerId}
        </Link>
      ),
    },
    { id: "plan", header: "Plan", accessorKey: "planName" },
    {
      id: "status",
      header: "Status",
      cell: ({ row }) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge kind="membership" value={row.original.status} />
          {isExpiringToday(row.original) ? <Badge tone="warning">Expiring today</Badge> : null}
        </span>
      ),
    },
    { id: "term", header: "Term", cell: ({ row }) => formatTerm(row.original, tz) },
    ...(hasUsage(list.data?.items ?? [])
      ? [{ id: "used", header: "Hours used", cell: ({ row }: { row: { original: CustomerMembership } }) => (row.original.includedMinutes === undefined || row.original.redeemedMinutes === undefined ? "" : `${formatDuration(row.original.redeemedMinutes)} of ${formatDuration(row.original.includedMinutes)}`) }]
      : []),
    ...(autopayVisible(list.data?.items ?? []) ? [consentCol] : []),
    {
      id: "utr",
      header: () => <span className="sr-only">Confirm payment</span>,
      cell: ({ row }) => (awaitingUtr(row.original) ? <Button icon="confirm" size="sm" onClick={() => setConfirming(row.original.id)}>Confirm UTR</Button> : null),
    },
    {
      id: "open",
      header: () => <span className="sr-only">Open</span>,
      cell: ({ row }) => (
        <Link className="text-primary-text underline-offset-4 hover:underline" href={`/memberships/${row.original.id}`} aria-label={`Open ${row.original.planName} membership`}>
          Open
        </Link>
      ),
    },
  ];
  return (
    <>
    <div className="flex items-center gap-2">
      <Button iconless variant={onlyExpiring ? "primary" : "secondary"} size="sm" aria-pressed={onlyExpiring} onClick={() => { pages.reset(); setOnlyExpiring((v) => !v); }}>
        Expiring today
      </Button>
    </div>
    <DataTable
      caption="Customer memberships"
      columns={columns}
      data={list.data?.items ?? []}
      getRowId={(m) => m.id}
      loading={list.isPending}
      error={list.error}
      onRetry={() => void list.refetch()}
      emptyTitle="No customer memberships yet"
      emptyDescription="Memberships appear here once a customer buys a plan from their profile."
      pagination={pages.pagination(list.data?.nextCursor)}
    />
    {confirming ? <ConfirmMembershipUpiDialog membershipId={confirming} open onOpenChange={(o) => !o && setConfirming(null)} /> : null}
    </>
  );
}
