"use client";

import type { ColumnDef } from "@tanstack/react-table";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button, buttonVariants } from "@/components/ui/button";
import { Icon } from "@/design-system/icons";
import { gameLabel } from "./game-label";
import { DatePicker } from "@/components/ui/date-picker";
import { DataTable } from "@/components/ui/data-table";
import { FilterSelect, FilterToolbar } from "@/components/ui/filter-toolbar";
import { Label } from "@/components/ui/label";
import { BookingStateBadge, PaymentStatusBadge } from "./BookingStatusBadges";
import { STATUS_MAP } from "@/design-system/patterns/status";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoneyOrNone } from "@/lib/formatting";
import type { Booking } from "@/lib/api/schemas";
import { useBookings, useResourceList } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { CheckoutHolds } from "./CheckoutHolds";
import { ConfirmPaymentDialog } from "./ConfirmPaymentDialog";
import { addDays, zonedDateStartIso } from "./time";
import { ForbiddenState } from "@/components/ui/states";

const ALL = "all";
/** Quick filters over the status filter. Unconfirmed bookings are the ones waiting for an admin to confirm a UPI payment. */
const TABS = [
  { value: ALL, label: "All" },
  { value: "confirmed", label: "Confirmed" },
  { value: "pending_payment", label: "Unconfirmed" },
];
const DEFAULTS = { state: ALL, stationId: ALL, from: "", to: "" };

export function BookingsListScreen() {
  const venue = useVenue();
  const { can } = useSession();
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const [confirming, setConfirming] = useState<string | null>(null);
  const stations = useResourceList("stations", { limit: 100 });

  const params = useMemo(
    () => ({
      limit: 20,
      cursor,
      state: f.state === ALL ? undefined : f.state,
      stationId: f.stationId === ALL ? undefined : f.stationId,
      from: f.from ? zonedDateStartIso(f.from, venue.timezone) : undefined,
      to: f.to ? zonedDateStartIso(addDays(f.to, 1), venue.timezone) : undefined,
    }),
    [cursor, f.state, f.stationId, f.from, f.to, venue.timezone],
  );
  const list = useBookings(params);
  const changeFilter = (patch: Partial<typeof DEFAULTS>) => {
    setCursors([]);
    setF(patch);
  };

  const columns = useMemo<ColumnDef<Booking, unknown>[]>(
    () => [
      {
        id: "customer",
        header: "Customer",
        accessorFn: (b) => b.customerName,
        cell: ({ row }) => (
          <Link className="whitespace-nowrap font-medium text-primary-text underline-offset-2 hover:underline" href={`/bookings/${row.original.id}`}>
            {row.original.customerName}
          </Link>
        ),
      },
      { id: "station", header: "Station", accessorFn: (b) => b.stationName },
      {
        id: "game",
        header: "Game",
        accessorFn: (b) => gameLabel(b.gameName, b.players),
        meta: { truncate: "16rem" },
      },
      { id: "accessories", header: "Accessories", enableSorting: false, accessorFn: (b) => b.accessoryNames?.join(", ") || "None", meta: { truncate: "14rem" } },
      {
        id: "start",
        header: "Time",
        accessorFn: (b) => b.currentStartAt,
        cell: ({ row }) => {
          const b = row.original;
          const shifted = b.currentStartAt !== b.originalStartAt;
          return (
            <span className="whitespace-nowrap">
              {formatInstant(b.currentStartAt, venue.timezone)}
              <span className="block text-caption text-foreground-muted">
                {b.durationMinutes} min{shifted ? `, shifted from ${formatInstant(b.originalStartAt, venue.timezone)}` : ""}
              </span>
            </span>
          );
        },
      },
      { id: "state", header: "Status", accessorFn: (b) => b.state, cell: ({ row }) => <BookingStateBadge booking={row.original} /> },
      { id: "total", header: "Total", enableSorting: false, meta: { numeric: true }, cell: ({ row }) => formatMoneyOrNone(row.original.total) },
      {
        id: "payment",
        header: "Payment",
        enableSorting: false,
        cell: ({ row }) => {
          const p = row.original.payment;
          if (!p) return <span className="text-foreground-muted">Not recorded</span>;
          return (
            <span>
              <PaymentStatusBadge booking={row.original} />
              {p.method === "cash" ? <span className="block text-caption text-foreground-muted">Cash at venue</span> : null}
              {p.utr ? <span className="block text-caption text-foreground-muted">UTR {p.utr}</span> : p.claimedUtr ? <span className="block text-caption text-foreground-muted">Customer UTR {p.claimedUtr}</span> : null}
            </span>
          );
        },
      },
      {
        id: "actions",
        header: "Actions",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.permittedActions.includes("confirm_payment") ? (
            <Button icon="confirm" size="sm" onClick={() => setConfirming(row.original.id)} aria-label={`Confirm payment for ${row.original.customerName}`}>
              Confirm payment
            </Button>
          ) : null,
      },
    ],
    [venue.timezone],
  );

  if (!can("operations.manage")) {
    return (
      <ScreenFrame path="/bookings">
        <ForbiddenState />
      </ScreenFrame>
    );
  }

  return (
    <ScreenFrame
      path="/bookings"
      actions={
        <Link href="/bookings/new" className={buttonVariants()}>
          <Icon name="add" /> New booking
        </Link>
      }
    >
      <div className="flex flex-col gap-4">
        <CheckoutHolds />
        <FilterToolbar
          onReset={() => { setCursors([]); reset(); }}
          dirty={f.state !== ALL || f.stationId !== ALL || Boolean(f.from) || Boolean(f.to)}
          moreActive={(f.from ? 1 : 0) + (f.to ? 1 : 0)}
          more={
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bk-from">From</Label>
                <DatePicker id="bk-from" value={f.from} onChange={(v) => changeFilter({ from: v })} placeholder="Any date" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bk-to">To</Label>
                <DatePicker id="bk-to" value={f.to} onChange={(v) => changeFilter({ to: v })} placeholder="Any date" />
              </div>
            </>
          }
          trailing={
            <div role="group" aria-label="Payment confirmation" className="inline-flex gap-1 rounded-lg border bg-surface p-0.5">
              {TABS.map((t) => (
                <Button iconless key={t.value} size="sm" variant={f.state === t.value ? "primary" : "ghost"} aria-pressed={f.state === t.value} onClick={() => changeFilter({ state: t.value })}>
                  {t.label}
                </Button>
              ))}
            </div>
          }
        >
          <FilterSelect
            label="Status"
            value={f.state}
            onValueChange={(v) => changeFilter({ state: v })}
            options={[{ value: ALL, label: "All statuses" }, ...Object.entries(STATUS_MAP.booking).map(([value, d]) => ({ value, label: d.label }))]}
          />
          <FilterSelect
            label="Station"
            value={f.stationId}
            onValueChange={(v) => changeFilter({ stationId: v })}
            options={[{ value: ALL, label: "All stations" }, ...(stations.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))]}
          />
        </FilterToolbar>
        <DataTable
          caption="Bookings"
          columns={columns}
          data={list.data?.items ?? []}
          getRowId={(b) => b.id}
          loading={list.isPending}
          error={list.error}
          onRetry={() => void list.refetch()}
          emptyTitle="No bookings match these filters"
          emptyIcon="bookings"
          emptyDescription="Change the filters or create a booking."
          pagination={{
            hasNext: Boolean(list.data?.nextCursor),
            hasPrevious: cursors.length > 0,
            onNext: () => list.data?.nextCursor && setCursors((c) => [...c, list.data!.nextCursor!]),
            onPrevious: () => setCursors((c) => c.slice(0, -1)),
          }}
        />
      </div>
      {confirming ? <ConfirmPaymentDialog bookingId={confirming} open onOpenChange={(o) => !o && setConfirming(null)} /> : null}
    </ScreenFrame>
  );
}
