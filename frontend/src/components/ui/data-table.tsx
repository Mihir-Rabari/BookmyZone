"use client";

import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Icon } from "@/design-system/icons";
import { Button } from "./button";
import { EmptyState, ErrorState, LoadingState } from "./states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table";

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    /** Keep this column pinned to the right edge while the table scrolls sideways. Defaults to true for a column with id "actions". */
    sticky?: boolean;
    /** Label for this column in the stacked card layout when its header is not plain text. */
    mobileLabel?: string;
  }
}

/** Below this width rows become stacked cards, so no column (above all Actions) can be cut off. */
export const STACK_BREAKPOINT_PX = 640;

function useBelowBreakpoint(px: number): boolean {
  const [below, setBelow] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(`(max-width: ${px - 1}px)`);
    const update = () => setBelow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [px]);
  return below;
}

const STICKY_CELL = "sticky right-0 z-10 bg-surface shadow-[-10px_0_8px_-8px_rgb(0_0_0/0.35)]";
const STICKY_HEAD = "sticky right-0 z-10 bg-surface-muted shadow-[-10px_0_8px_-8px_rgb(0_0_0/0.35)]";

export interface DataTablePagination {
  hasNext: boolean;
  hasPrevious: boolean;
  onNext: () => void;
  onPrevious: () => void;
}

export interface DataTableProps<T> {
  /** Accessible table name. */
  caption: string;
  columns: ColumnDef<T, unknown>[];
  data: readonly T[];
  getRowId: (row: T) => string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  /** Cursor pagination (server side). Sorting applies to the loaded page only. */
  pagination?: DataTablePagination;
  /** Custom stacked-card content for a row below the breakpoint. Default: one label and value per column. */
  mobileCard?: (row: T) => ReactNode;
}

/** TanStack Table wrapper with loading, error, empty states and cursor pagination. */
export function DataTable<T>({
  caption,
  columns,
  data,
  getRowId,
  loading,
  error,
  onRetry,
  emptyTitle = "Nothing here yet",
  emptyDescription,
  pagination,
  mobileCard,
}: DataTableProps<T>) {
  const stacked = useBelowBreakpoint(STACK_BREAKPOINT_PX);
  const [sorting, setSorting] = useState<SortingState>([]);
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: data as T[],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getRowId: (row) => getRowId(row),
  });

  if (loading) return <LoadingState label={`Loading ${caption}`} />;
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (data.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  const isSticky = (c: { id: string; columnDef: { meta?: { sticky?: boolean } } }) => c.columnDef.meta?.sticky ?? c.id === "actions";
  const headers = table.getHeaderGroups()[0]?.headers ?? [];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {stacked ? (
        <ul aria-label={caption} className="flex flex-col gap-3" data-testid="data-table-cards">
          {table.getRowModel().rows.map((row) => (
            <li key={row.id} className="rounded-lg border bg-surface p-3 shadow-[var(--cmp-card-shadow)]">
              {mobileCard ? (
                mobileCard(row.original)
              ) : (
                <dl className="flex flex-col gap-2 text-sm">
                  {row.getVisibleCells().map((cell) => {
                    const header = headers.find((h) => h.column.id === cell.column.id);
                    const actions = isSticky(cell.column);
                    const label = cell.column.columnDef.meta?.mobileLabel ?? (typeof cell.column.columnDef.header === "string" ? cell.column.columnDef.header : null);
                    return (
                      <div key={cell.id} className={cn("flex items-start justify-between gap-3", actions && "mt-1 justify-start border-t pt-3")}>
                        {actions ? null : <dt className="shrink-0 text-foreground-muted">{label ?? (header ? flexRender(header.column.columnDef.header, header.getContext()) : null)}</dt>}
                        <dd className={cn("min-w-0", !actions && "text-right")}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</dd>
                      </div>
                    );
                  })}
                </dl>
              )}
            </li>
          ))}
        </ul>
      ) : (
      <Table aria-label={caption}>
        <TableHeader>
          {table.getHeaderGroups().map((hg) => (
            <TableRow key={hg.id} className="hover:bg-transparent">
              {hg.headers.map((h) => {
                const sortable = h.column.getCanSort();
                const dir = h.column.getIsSorted();
                return (
                  <TableHead
                    key={h.id}
                    className={isSticky(h.column) ? STICKY_HEAD : undefined}
                    aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined}
                  >
                    {h.isPlaceholder ? null : sortable ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 font-medium"
                        onClick={h.column.getToggleSortingHandler()}
                      >
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        {dir ? <Icon name={dir === "asc" ? "chevronUp" : "chevronDown"} className="h-4 w-4" /> : null}
                      </button>
                    ) : (
                      flexRender(h.column.columnDef.header, h.getContext())
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow key={row.id}>
              {row.getVisibleCells().map((cell) => (
                <TableCell key={cell.id} className={isSticky(cell.column) ? STICKY_CELL : undefined}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      )}
      {pagination ? (
        <nav aria-label={`${caption} pagination`} className="flex justify-end gap-2">
          <Button icon="chevronLeft" variant="secondary" size="sm" disabled={!pagination.hasPrevious} onClick={pagination.onPrevious}>
            Previous
          </Button>
          <Button icon="chevronRight" variant="secondary" size="sm" disabled={!pagination.hasNext} onClick={pagination.onNext}>
            Next
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
