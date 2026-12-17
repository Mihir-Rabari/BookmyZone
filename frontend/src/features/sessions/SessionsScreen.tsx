"use client";

import type { ColumnDef } from "@tanstack/react-table";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { FilterSelect, FilterToolbar } from "@/components/ui/filter-toolbar";
import { InlineNotice } from "@/components/ui/inline-notice";
import { ForbiddenState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatDuration, formatInstant } from "@/lib/formatting";
import type { SessionRecord } from "@/lib/api/schemas";
import { useSessions } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { CollectDueDialog } from "@/features/attention/CollectDueDialog";
import { UnpaidBadge } from "@/features/bookings/UnpaidBadge";
import { CompleteSessionDialog } from "./CompleteSessionDialog";
import { ExtendSessionDialog } from "./ExtendSessionDialog";

const ALL = "all";

export function SessionsScreen() {
  const venue = useVenue();
  const { can } = useSession();
  const [f, setF, reset] = useUrlState({ state: ALL });
  const [cursors, setCursors] = useState<string[]>([]);
  const [completing, setCompleting] = useState<SessionRecord | null>(null);
  const [extending, setExtending] = useState<SessionRecord | null>(null);
  const [endingEarly, setEndingEarly] = useState<SessionRecord | null>(null);
  const [collecting, setCollecting] = useState<SessionRecord | null>(null);
  const cursor = cursors[cursors.length - 1];
  const list = useSessions({ limit: 20, cursor, state: f.state === ALL ? undefined : f.state });

  const columns = useMemo<ColumnDef<SessionRecord, unknown>[]>(
    () => [
      { id: "station", header: "Station", accessorFn: (s) => s.stationName, cell: ({ row }) => <span className="font-medium">{row.original.stationName}</span> },
      { id: "customer", header: "Customer", accessorFn: (s) => s.customerName, meta: { truncate: "14rem" } },
      { id: "state", header: "Status", accessorFn: (s) => s.state, cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            <StatusBadge kind="session" value={row.original.state} />
            {row.original.state === "live" ? <UnpaidBadge due={row.original.due} /> : null}
          </div>
        ),
      },
      { id: "started", header: "Started", accessorFn: (s) => s.startedAt ?? "", cell: ({ row }) => (row.original.startedAt ? formatInstant(row.original.startedAt, venue.timezone) : "Not started") },
      { id: "ended", header: "Ended", enableSorting: false, cell: ({ row }) => (row.original.endedAt ? formatInstant(row.original.endedAt, venue.timezone) : "Running") },
      { id: "reserved", header: "Reserved", meta: { numeric: true }, accessorFn: (s) => s.reservedMinutes, cell: ({ row }) => formatDuration(row.original.reservedMinutes) },
      {
        id: "actual",
        header: "Actual",
        meta: { numeric: true },
        accessorFn: (s) => s.actualMinutes ?? -1,
        cell: ({ row }) => (row.original.actualMinutes === null ? "In progress" : formatDuration(row.original.actualMinutes)),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-2">
            <Link className="text-body font-medium text-primary-text underline-offset-2 hover:underline" href={`/bookings/${row.original.bookingId}`}>
              Booking
            </Link>
            {row.original.state === "live" && row.original.due && BigInt(row.original.due.amountMinor) > 0n ? (
              <Button icon="payments" size="sm" variant="secondary" onClick={() => setCollecting(row.original)}>
                Mark collected
              </Button>
            ) : null}
            {row.original.state === "live" ? (
              <>
                <Button icon="add" size="sm" variant="secondary" onClick={() => setExtending(row.original)}>
                  Extend
                </Button>
                <Button icon="complete" size="sm" variant="secondary" onClick={() => setEndingEarly(row.original)}>
                  End early
                </Button>
                <Button icon="complete" size="sm" onClick={() => setCompleting(row.original)}>
                  Complete
                </Button>
              </>
            ) : null}
          </div>
        ),
      },
    ],
    [venue.timezone],
  );

  if (!can("operations.manage")) {
    return (
      <ScreenFrame path="/sessions">
        <ForbiddenState />
      </ScreenFrame>
    );
  }

  return (
    <ScreenFrame path="/sessions">
      <div className="flex flex-col gap-4">
        <FilterToolbar onReset={() => { setCursors([]); reset(); }} dirty={f.state !== ALL}>
          <FilterSelect
            label="Status"
            value={f.state}
            onValueChange={(v) => { setCursors([]); setF({ state: v }); }}
            options={[{ value: ALL, label: "All sessions" }, { value: "live", label: "Live" }, { value: "completed", label: "Completed" }]}
          />
        </FilterToolbar>
        <InlineNotice tone="info">Actual time is recorded separately from the reserved time. Time beyond the booking is never charged; extra play needs a new booking.</InlineNotice>
        <DataTable
          caption="Sessions"
          columns={columns}
          data={list.data?.items ?? []}
          getRowId={(s) => s.id}
          loading={list.isPending}
          error={list.error}
          onRetry={() => void list.refetch()}
          emptyTitle="No sessions yet"
          emptyIcon="sessions"
          emptyDescription="Sessions appear after a booking is checked in."
          pagination={{
            hasNext: Boolean(list.data?.nextCursor),
            hasPrevious: cursors.length > 0,
            onNext: () => list.data?.nextCursor && setCursors((c) => [...c, list.data!.nextCursor!]),
            onPrevious: () => setCursors((c) => c.slice(0, -1)),
          }}
        />
      </div>
      {collecting ? <CollectDueDialog item={{ customerName: collecting.customerName, stationName: collecting.stationName }} bookingId={collecting.bookingId} onOpenChange={(o) => !o && setCollecting(null)} /> : null}
      {completing ? <CompleteSessionDialog session={completing} open onOpenChange={(o) => !o && setCompleting(null)} /> : null}
      {endingEarly ? <CompleteSessionDialog early session={endingEarly} open onOpenChange={(o) => !o && setEndingEarly(null)} /> : null}
      {extending ? <ExtendSessionDialog session={extending} open onOpenChange={(o) => !o && setExtending(null)} /> : null}
    </ScreenFrame>
  );
}
