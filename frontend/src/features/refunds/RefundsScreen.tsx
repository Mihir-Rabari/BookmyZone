"use client";

import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { FilterBar } from "@/components/ui/filter-bar";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { Icon } from "@/design-system/icons";
import type { Refund } from "@/lib/api/schemas";
import { useVenue, useVenueId } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { useApi } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";
import { useUrlState } from "@/lib/url-state";
import { ALL, useCursorPager } from "../payments/lib";
import { IN_FLIGHT_REFUND, nextRefundPollDelay } from "./polling";

const STATUS_OPTIONS = [
  { value: ALL, label: "All statuses" },
  { value: "requested", label: "Requested" },
  { value: "processing", label: "Processing" },
  { value: "processed", label: "Processed" },
  { value: "failed", label: "Failed" },
];

export function RefundsScreen() {
  const api = useApi();
  const venueId = useVenueId();
  const venue = useVenue();
  const [f, setF, reset] = useUrlState({ status: ALL });
  const pager = useCursorPager();
  const params = { status: f.status === ALL ? undefined : f.status, cursor: pager.cursor };
  const polls = useRef(0);
  const [gaveUp, setGaveUp] = useState(false);

  const query = useQuery({
    queryKey: queryKeys.venue(venueId).refunds.list(params),
    queryFn: async ({ signal }) => {
      const r = await api.refunds.list(venueId, params, { signal });
      return r;
    },
    // Bounded polling while a refund is still moving through the provider.
    refetchInterval: (q) => {
      const inFlight = q.state.data?.items.some((r) => (IN_FLIGHT_REFUND as readonly string[]).includes(r.status)) ?? false;
      if (!inFlight) {
        polls.current = 0;
        if (gaveUp) queueMicrotask(() => setGaveUp(false));
        return false;
      }
      const delay = nextRefundPollDelay(true, polls.current);
      polls.current += 1;
      if (delay === false) queueMicrotask(() => setGaveUp(true));
      return delay;
    },
  });
  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const inFlight = items.some((r) => (IN_FLIGHT_REFUND as readonly string[]).includes(r.status));

  const columns = useMemo<ColumnDef<Refund, unknown>[]>(
    () => [
      { accessorKey: "id", header: "Refund" },
      {
        id: "payment",
        header: "Payment",
        cell: ({ row }) => (
          <Link className="text-primary-text underline-offset-4 hover:underline" href={`/payments?detail=${encodeURIComponent(row.original.paymentId)}`}>
            {row.original.paymentId}
          </Link>
        ),
      },
      { id: "status", header: "Status", cell: ({ row }) => <StatusBadge kind="refund" value={row.original.status} /> },
      { id: "amount", header: "Amount", cell: ({ row }) => <span className="tabular-nums">{formatMoney(row.original.amount)}</span> },
      { accessorKey: "reason", header: "Reason" },
      { id: "created", header: "Requested", cell: ({ row }) => formatInstant(row.original.createdAt, venue.timezone) },
    ],
    [venue.timezone],
  );

  return (
    <ScreenFrame path="/refunds">
      <div className="flex flex-col gap-4">
        <FilterBar
          label="Refund filters"
          onReset={() => {
            reset();
            pager.reset();
          }}
        >
          <FormField label="Status">
            <Select
              options={STATUS_OPTIONS}
              value={f.status}
              onValueChange={(v) => {
                pager.reset();
                setF({ status: v });
              }}
            />
          </FormField>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              polls.current = 0;
              setGaveUp(false);
              void query.refetch();
            }}
            loading={query.isFetching && !query.isPending}
          >
            <Icon name="refresh" /> Refresh
          </Button>
        </FilterBar>
        {inFlight || gaveUp ? (
          <p role="status" className="rounded-md border border-tone-info-border bg-tone-info-bg p-3 text-sm text-tone-info-fg">
            {gaveUp
              ? "Some refunds are still processing. Automatic updates stopped; use Refresh to check again."
              : "Some refunds are still processing. This list updates automatically."}
          </p>
        ) : null}
        <DataTable
          caption="Refunds"
          columns={columns}
          data={items}
          getRowId={(r) => r.id}
          loading={query.isPending}
          error={query.error}
          onRetry={() => query.refetch()}
          emptyTitle="No refunds"
          emptyDescription="Refunds requested from a payment or a cancellation appear here."
          pagination={{
            hasNext: Boolean(query.data?.nextCursor),
            hasPrevious: pager.hasPrevious,
            onNext: () => query.data?.nextCursor && pager.next(query.data.nextCursor),
            onPrevious: pager.previous,
          }}
        />
      </div>
    </ScreenFrame>
  );
}
