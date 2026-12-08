"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { Icon } from "@/design-system/icons";
import { describeError } from "@/lib/api";
import type { LoyaltyPool } from "@/lib/api/schemas";
import { useVenueId } from "@/lib/auth/session";
import { formatDuration } from "@/lib/formatting";
import { scopeOverlap } from "@/lib/loyalty-scope";
import { useApi, useResourceList, useResourceMutations } from "@/lib/query/hooks";
import { RewardsPanel } from "../customers/RewardsPanel";
import { LoyaltyWizard } from "./LoyaltyWizard";
import { overlapWhere, scopeChips, useScopeLookups } from "./scope-ui";

const hoursText = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;

/**
 * Loyalty rules. Each loyalty counts the paid hours that match what it covers (station types, players, games, accessories) and
 * earns free hours that can be used on the same kind of booking. When two can match one booking the higher priority earns.
 */
export function LoyaltyScreen() {
  const { toast } = useToast();
  const list = useResourceList("loyalty-pools", { limit: 100 });
  const mutations = useResourceMutations("loyalty-pools");
  const lookups = useScopeLookups();
  const [editing, setEditing] = useState<LoyaltyPool | "new" | null>(null);
  const [removing, setRemoving] = useState<LoyaltyPool | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const pools = useMemo(() => [...(list.data?.items ?? [])].sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name)), [list.data]);

  const overlaps = useMemo(() => {
    const universe = { stationTypeIds: lookups.types.map((t) => t.id), gameIds: lookups.games.map((g) => g.id) };
    const active = pools.filter((p) => p.active);
    return active.flatMap((a, i) =>
      active.slice(i + 1).flatMap((b) => {
        const x = scopeOverlap(a, b, universe);
        if (!x.overlaps) return [];
        const [first, second] = a.priority === b.priority ? [a, b] : a.priority > b.priority ? [a, b] : [b, a];
        return [{ key: `${a.id}:${b.id}`, first, second, tie: a.priority === b.priority, where: overlapWhere(x, lookups.names, lookups.types.length) }];
      }),
    );
  }, [pools, lookups]);

  const toggle = async (p: LoyaltyPool) => {
    setActionError(null);
    try {
      await mutations.update.mutateAsync({ id: p.id, patch: { active: !p.active }, expectedVersion: p.version });
      toast({ title: `${p.name} turned ${p.active ? "off" : "on"}`, tone: "success" });
    } catch (e) {
      setActionError(describeError(e).message);
    }
  };

  const columns: ColumnDef<LoyaltyPool, unknown>[] = [
    {
      id: "name",
      header: "Loyalty",
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-medium">{row.original.name}</span>
          <span className="text-xs text-foreground-muted">
            Pay {hoursText(row.original.thresholdHours)}, get {hoursText(row.original.rewardHours)} free
            {row.original.repeatsPerMonth === null ? "" : `, up to ${row.original.repeatsPerMonth} a month`}
          </span>
        </div>
      ),
    },
    {
      id: "covers",
      header: "Counts",
      cell: ({ row }) => (
        <ul className="flex flex-wrap gap-1">
          {scopeChips(row.original, lookups.names).map((c) => <li key={c}><Badge tone="neutral">{c}</Badge></li>)}
        </ul>
      ),
    },
    { id: "priority", header: "Priority", accessorFn: (r) => r.priority },
    { id: "expiry", header: "Free hours last", accessorFn: (r) => `${r.expiryDays} days` },
    { id: "status", header: "Status", cell: ({ row }) => <Badge tone={row.original.active ? "success" : "neutral"}>{row.original.active ? "On" : "Off"}</Badge> },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const p = row.original;
        return (
          <span className="flex justify-end gap-1">
            <Button icon="edit" variant="ghost" size="sm" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>Edit</Button>
            <Button icon={p.active ? "pause" : "play"} variant="ghost" size="sm" onClick={() => void toggle(p)} aria-label={`${p.active ? "Turn off" : "Turn on"} ${p.name}`}>{p.active ? "Turn off" : "Turn on"}</Button>
            <Button icon="archive" variant="ghost" size="sm" onClick={() => setRemoving(p)} aria-label={`Remove ${p.name}`}>Remove</Button>
          </span>
        );
      },
    },
  ];

  return (
    <ScreenFrame path="/loyalty" actions={<Button icon="add" onClick={() => setEditing("new")}>New loyalty</Button>}>
      <div className="flex flex-col gap-6">
        {actionError ? <p role="alert" className="text-sm text-tone-danger-fg">{actionError}</p> : null}

        {overlaps.length > 0 ? (
          <section aria-labelledby="overlap-heading" className="flex flex-col gap-2 rounded-md border border-tone-warning-border bg-tone-warning-bg p-4 text-sm text-tone-warning-fg" data-testid="overlap-summary">
            <h2 id="overlap-heading" className="flex items-center gap-1.5 font-semibold"><Icon name="warning" /> {overlaps.length === 1 ? "1 overlap" : `${overlaps.length} overlaps`} between loyalties</h2>
            <p>Where two loyalties match the same booking, only the one with the higher priority earns.</p>
            <ul className="flex flex-col gap-1">
              {overlaps.map((o) => (
                <li key={o.key}>
                  <strong>{o.first.name}</strong> and <strong>{o.second.name}</strong> both match {o.where}.{" "}
                  {o.tie ? "They have the same priority: change one of them." : `${o.first.name} (priority ${o.first.priority}) earns there, ${o.second.name} (${o.second.priority}) does not.`}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="loyalties-heading" className="flex flex-col gap-3">
          <h2 id="loyalties-heading" className="text-base font-semibold">Loyalties</h2>
          <DataTable
            caption="Loyalties"
            columns={columns}
            data={pools}
            getRowId={(p) => p.id}
            loading={list.isPending}
            error={list.error}
            onRetry={() => void list.refetch()}
            emptyTitle="No loyalties yet"
            emptyDescription="Create a loyalty, for example one for single-player PS5 and another for multiplayer, so customers earn free hours from paid play time."
          />
        </section>

        <RetiredPrograms />
        <CustomerProgress />
      </div>

      <LoyaltyWizard
        open={editing !== null}
        pool={editing === "new" || editing === null ? undefined : editing}
        onOpenChange={(o) => !o && setEditing(null)}
        onSaved={(p) => {
          setEditing(null);
          toast({ title: `${p.name} saved`, tone: "success" });
        }}
      />
      <RemoveDialog
        pool={removing}
        onCancel={() => setRemoving(null)}
        loading={mutations.archive.isPending}
        onConfirm={async (p) => {
          setActionError(null);
          try {
            await mutations.archive.mutateAsync({ id: p.id, expectedVersion: p.version });
            toast({ title: `${p.name} removed`, tone: "success" });
          } catch (e) {
            setActionError(describeError(e).message);
          }
          setRemoving(null);
        }}
      />
    </ScreenFrame>
  );
}

/** Confirmation that says what removing touches before it happens. */
function RemoveDialog({ pool, onCancel, onConfirm, loading }: { pool: LoyaltyPool | null; onCancel: () => void; onConfirm: (p: LoyaltyPool) => void; loading: boolean }) {
  const api = useApi();
  const venueId = useVenueId();
  const impact = useQuery({
    queryKey: ["loyalty-impact", venueId, pool?.id],
    queryFn: ({ signal }) => api.loyaltyPools.impact(venueId, pool!.id, { signal }),
    enabled: Boolean(pool),
    retry: false,
  });
  const i = impact.data;
  return (
    <ConfirmDialog
      open={pool !== null}
      onOpenChange={(o) => !o && onCancel()}
      title={`Remove ${pool?.name ?? "loyalty"}?`}
      description="It stops earning and leaves this list. To pause it and keep its settings, turn it off instead."
      confirmLabel="Remove loyalty" confirmIcon="archive"
      destructive
      loading={loading}
      onConfirm={() => pool && onConfirm(pool)}
    >
      <div aria-live="polite" className="flex flex-col gap-1.5 text-sm" data-testid="remove-impact">
        <p className="font-medium">What this affects</p>
        {impact.isPending ? <p className="text-foreground-muted">Checking customers…</p> : null}
        {impact.isError ? <p role="alert" className="text-tone-danger-fg">Could not load the impact: {describeError(impact.error).message}</p> : null}
        {i ? (
          <ul className="list-disc pl-5">
            <li>
              {i.customersWithProgress === 0
                ? "No customer has progress towards it this month."
                : `${i.customersWithProgress} customer${i.customersWithProgress === 1 ? "" : "s"} ha${i.customersWithProgress === 1 ? "s" : "ve"} progress this month (${hoursText(i.hoursCountedThisMonth)} counted). That progress stops growing and is not moved to another loyalty.`}
            </li>
            <li>
              {i.customersWithFreeHours === 0
                ? "No customer holds free hours from it."
                : `${i.customersWithFreeHours} customer${i.customersWithFreeHours === 1 ? "" : "s"} hold${i.customersWithFreeHours === 1 ? "s" : ""} ${hoursText(i.freeHoursAvailable)} of free hours already earned. They stay usable until they expire, on bookings it covers.`}
            </li>
            <li>
              {i.bookingsHoldingFreeHours === 0
                ? "No upcoming booking has its free hours reserved."
                : `${i.bookingsHoldingFreeHours} booking${i.bookingsHoldingFreeHours === 1 ? "" : "s"} ${i.bookingsHoldingFreeHours === 1 ? "has" : "have"} ${hoursText(i.reservedFreeHours)} reserved. They are kept.`}
            </li>
          </ul>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}

/** Accumulation-window programs are retired. Only shown when some still exist, read only, so nothing earns out of sight. */
function RetiredPrograms() {
  const programs = useResourceList("loyalty-programs", { limit: 50 });
  const items = programs.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="retired-heading" className="flex flex-col gap-2 rounded-md border p-4 text-sm" data-testid="retired-programs">
      <h2 id="retired-heading" className="text-base font-semibold">Retired programs</h2>
      <p className="text-foreground-muted">Accumulation-window programs no longer earn rewards and cannot be edited. Free hours they already granted stay usable until they expire. Create a loyalty above to replace them.</p>
      <ul className="flex flex-col gap-1">
        {items.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{p.name}</span>
            <span className="text-foreground-muted">Paid {formatDuration(p.paidMinutesThreshold)}, earned {formatDuration(p.rewardMinutes)} within {p.periodDays} days</span>
            <Badge tone="neutral">Retired</Badge>
          </li>
        ))}
      </ul>
    </section>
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
