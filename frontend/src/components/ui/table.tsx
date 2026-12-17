import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * Table primitives. The wrapper scrolls (x and y, max 70vh) so the header row stays pinned while rows scroll.
 * 13.5px text, 48px rows, hairline row dividers, soft hover. Prefer DataTable; use these only for static tables.
 */
export function Table({ className, ...props }: HTMLAttributes<HTMLTableElement>) {
  return (
    <div data-testid="table-scroll" className="bmz-rows relative max-h-[70vh] w-full max-w-full min-w-0 overflow-x-auto overflow-y-auto rounded-xl border bg-surface shadow-[var(--cmp-card-shadow)]">
      <table className={cn("w-full caption-bottom border-separate border-spacing-0 text-table", className)} {...props} />
    </div>
  );
}
export function TableHeader(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className="text-left text-foreground-muted" {...props} />;
}
export function TableBody(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className="[&_tr:last-child>td]:border-b-0" {...props} />;
}
export function TableRow({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("group/row hover:bg-primary-subtle/50 even:bg-surface-muted/25", className)} {...props} />;
}
export function TableHead({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      className={cn("sticky top-0 z-20 h-11 whitespace-nowrap border-b bg-surface-muted px-4 text-caption font-semibold uppercase tracking-wide", className)}
      {...props}
    />
  );
}
export function TableCell({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("h-12 border-b px-4 py-2 align-middle", className)} {...props} />;
}
