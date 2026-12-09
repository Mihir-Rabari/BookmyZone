"use client";

import Link from "next/link";
import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { BookingStatusBadges } from "@/features/bookings/BookingStatusBadges";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { describeError } from "@/lib/api";
import type { Booking, CustomerMembership } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatDuration, formatInstant, formatMoneyOrNone } from "@/lib/formatting";
import { useBookings, useCustomerMemberships, useResource, useResourceMutations } from "@/lib/query/hooks";
import { formatTerm, hasUsage } from "../memberships/term";
import { ConfirmMembershipUpiDialog } from "../memberships/ConfirmMembershipUpiDialog";
import { autopayVisible, awaitingUtr, expiringToday, isExpiringToday } from "../memberships/expiry";
import { AddMembershipDialog } from "./AddMembershipDialog";
import { CustomerFormDialog } from "./CustomerFormDialog";
import { CustomerDuesPanel } from "@/features/documents/DuesPanel";
import { useCustomerDues } from "@/features/documents/hooks";
import { RewardsPanel } from "./RewardsPanel";
import { useCursorPages } from "./use-cursor-pages";

export function CustomerProfileScreen({ id }: { id: string }) {
  const { toast } = useToast();
  const q = useResource("customers", id);
  const mutations = useResourceMutations("customers");
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const c = q.data;
  const archived = c?.status === "archived";

  const toggleArchive = async () => {
    if (!c) return;
    setActionError(null);
    try {
      if (archived) await mutations.restore.mutateAsync({ id: c.id, expectedVersion: c.version });
      else await mutations.archive.mutateAsync({ id: c.id, expectedVersion: c.version });
      toast({ title: archived ? `${c.name} restored` : `${c.name} archived`, tone: "success" });
    } catch (e) {
      setActionError(describeError(e).message);
    }
    setArchiving(false);
  };

  return (
    <ScreenFrame
      key={id}
      path="/customers"
      title={c ? c.name : "Customer profile"}
      actions={
        c ? (
          <div className="flex gap-2">
            <Button icon="edit" variant="secondary" disabled={archived} onClick={() => setEditing(true)}>
              Edit
            </Button>
            {archived ? (
              <Button icon="restore" variant="secondary" loading={mutations.restore.isPending} onClick={() => void toggleArchive()}>
                Restore customer
              </Button>
            ) : (
              <Button icon="archive" variant="secondary" onClick={() => setArchiving(true)}>
                Archive
              </Button>
            )}
          </div>
        ) : undefined
      }
    >
      {q.isPending ? <LoadingState label="Loading customer" /> : null}
      {q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
      {c ? (
        <div className="flex flex-col gap-4">
          {actionError ? <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{actionError}</p> : null}
          {archived ? <p role="status" className="rounded-md border p-3 text-sm">This customer is archived. Restore the customer to edit or book for them.</p> : null}
          <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Status" value={<Badge tone={archived ? "neutral" : "success"}>{archived ? "Archived" : "Active"}</Badge>} />
            <Field label="Phone" value={c.phone || "Not set"} />
            <Field label="Email" value={c.email ?? "Not set"} />
            <Field label="Customer since" value={<CustomerSince iso={c.createdAt} />} />
            <Field label="Notes" value={c.notes || "None"} />
          </Card>
          <Tabs defaultValue="memberships" className="flex flex-col gap-4">
            <TabsList aria-label="Customer sections">
              <TabsTrigger value="memberships">Memberships</TabsTrigger>
              <TabsTrigger value="rewards">Rewards and ledger</TabsTrigger>
              <TabsTrigger value="dues">Dues</TabsTrigger>
              <TabsTrigger value="history">Booking history</TabsTrigger>
            </TabsList>
            <TabsContent value="memberships"><MembershipsSection customerId={c.id} disabled={archived} /></TabsContent>
            <TabsContent value="rewards"><RewardsPanel customerId={c.id} /></TabsContent>
            <TabsContent value="dues"><CustomerDues customerId={c.id} /></TabsContent>
            <TabsContent value="history"><HistorySection customerId={c.id} /></TabsContent>
          </Tabs>
          <CustomerFormDialog
            open={editing}
            onOpenChange={setEditing}
            customer={c}
            onSaved={(saved) => {
              setEditing(false);
              toast({ title: `${saved.name} saved`, tone: "success" });
            }}
          />
          <ConfirmDialog
            open={archiving}
            onOpenChange={setArchiving}
            title={`Archive ${c.name}?`}
            description="Archived customers stay in history and reports but cannot take new bookings. You can restore them later."
            confirmLabel="Archive customer" confirmIcon="archive"
            destructive
            loading={mutations.archive.isPending}
            onConfirm={() => void toggleArchive()}
          />
        </div>
      ) : null}
    </ScreenFrame>
  );
}

function CustomerSince({ iso }: { iso: string }) {
  const venue = useVenue();
  return <>{formatInstant(iso, venue.timezone, { dateStyle: "medium" })}</>;
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-foreground-muted">{label}</span>
      <span className="text-sm font-medium">{value}</span>
    </div>
  );
}

function MembershipsSection({ customerId, disabled }: { customerId: string; disabled: boolean }) {
  const venue = useVenue();
  const { toast } = useToast();
  const q = useCustomerMemberships(customerId);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const expiring = expiringToday(q.data ?? []);
  const columns: ColumnDef<CustomerMembership, unknown>[] = [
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
    { id: "term", header: "Term", cell: ({ row }) => formatTerm(row.original, venue.timezone) },
    ...(hasUsage(q.data ?? []) ? [
      { id: "included", header: "Included", cell: ({ row }: { row: { original: CustomerMembership } }) => (row.original.includedMinutes === undefined ? "" : formatDuration(row.original.includedMinutes)) },
      { id: "redeemed", header: "Redeemed", cell: ({ row }: { row: { original: CustomerMembership } }) => (row.original.redeemedMinutes === undefined ? "" : formatDuration(row.original.redeemedMinutes)) },
      { id: "remaining", header: "Remaining", cell: ({ row }: { row: { original: CustomerMembership } }) => (row.original.includedMinutes === undefined || row.original.redeemedMinutes === undefined ? "" : formatDuration(Math.max(0, row.original.includedMinutes - row.original.redeemedMinutes))) },
    ] : []),
    ...(autopayVisible(q.data ?? []) ? [{ id: "consent", header: "Autopay", cell: ({ row }: { row: { original: CustomerMembership } }) => ({ none: "No consent", granted: "Consent granted", revoked: "Consent revoked" })[row.original.autopayConsent] }] : []),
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
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-foreground-muted">The default free plan always applies. Paid memberships below add benefits.</p>
        <Button icon="add" variant="secondary" size="sm" disabled={disabled} onClick={() => setAdding(true)}>
          Add membership
        </Button>
      </div>
      {expiring.length > 0 ? (
        <section aria-label="Expiring today" className="flex flex-col gap-1 rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm">
          <h3 className="font-medium">Expiring today</h3>
          <ul>{expiring.map((m) => <li key={m.id}>{m.planName} ends today at {formatInstant(m.endAt ?? m.startAt, venue.timezone, { timeStyle: "short" })}</li>)}</ul>
        </section>
      ) : null}
      <DataTable
        caption="Customer memberships"
        columns={columns}
        data={q.data ?? []}
        getRowId={(m) => m.id}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        emptyTitle="No paid memberships"
        emptyDescription="This customer is on the default free plan only."
      />
      {confirming ? <ConfirmMembershipUpiDialog membershipId={confirming} open onOpenChange={(o) => !o && setConfirming(null)} /> : null}
      <AddMembershipDialog
        customerId={customerId}
        open={adding}
        onOpenChange={setAdding}
        onAdded={(name, awaitingUtrNow) => {
          setAdding(false);
          toast({ title: awaitingUtrNow ? `${name} added, confirm the UTR to activate it` : `${name} membership added`, tone: "success" });
        }}
      />
    </div>
  );
}

function HistorySection({ customerId }: { customerId: string }) {
  const venue = useVenue();
  const pages = useCursorPages();
  const q = useBookings({ customerId, cursor: pages.cursor, limit: 20 });
  const columns: ColumnDef<Booking, unknown>[] = [
    { id: "when", header: "Start", cell: ({ row }) => formatInstant(row.original.currentStartAt, venue.timezone) },
    { id: "station", header: "Station", accessorKey: "stationName" },
    { id: "game", header: "Game", accessorKey: "gameName" },
    { id: "duration", header: "Duration", cell: ({ row }) => formatDuration(row.original.durationMinutes) },
    { id: "state", header: "State", cell: ({ row }) => <BookingStatusBadges booking={row.original} /> },
    { id: "total", header: "Total", cell: ({ row }) => formatMoneyOrNone(row.original.total) },
    {
      id: "open",
      header: () => <span className="sr-only">Open</span>,
      cell: ({ row }) => (
        <Link className="text-primary-text underline-offset-4 hover:underline" href={`/bookings/${row.original.id}`} aria-label={`Open booking at ${row.original.stationName}`}>
          Open
        </Link>
      ),
    },
  ];
  return (
    <DataTable
      caption="Booking history"
      columns={columns}
      data={q.data?.items ?? []}
      getRowId={(b) => b.id}
      loading={q.isPending}
      error={q.error}
      onRetry={() => void q.refetch()}
      emptyTitle="No bookings yet"
      emptyDescription="Bookings for this customer will be listed here."
      pagination={pages.pagination(q.data?.nextCursor)}
    />
  );
}

function CustomerDues({ customerId }: { customerId: string }) {
  return <CustomerDuesPanel customerId={customerId} query={useCustomerDues(customerId)} />;
}
