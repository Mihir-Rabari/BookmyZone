import { render, screen, within } from "@testing-library/react";
import type { ColumnDef } from "@tanstack/react-table";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataTable } from "./data-table";

interface Row {
  id: string;
  name: string;
}
const columns: ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorFn: (r) => r.name },
  { id: "actions", header: () => <span className="sr-only">Actions</span>, enableSorting: false, cell: ({ row }) => <button type="button">Complete {row.original.name}</button> },
];
const data: Row[] = [{ id: "1", name: "Console 1" }, { id: "2", name: "PC 2" }];

function setNarrow(narrow: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: narrow,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => setNarrow(false));

describe("DataTable on narrow screens", () => {
  it("keeps the table in a horizontal scroll container with the Actions column pinned to the right", () => {
    setNarrow(false);
    render(<DataTable caption="Sessions" columns={columns} data={data} getRowId={(r) => r.id} />);
    const scroll = screen.getByTestId("table-scroll");
    expect(scroll.className).toMatch(/overflow-x-auto/);
    const table = within(scroll).getByRole("table", { name: "Sessions" });
    const button = within(table).getByRole("button", { name: "Complete Console 1" });
    const cell = button.closest("td")!;
    expect(cell.className).toMatch(/sticky/);
    expect(cell.className).toMatch(/right-0/);
    expect(cell.className).toMatch(/bg-surface/);
    // The header of that column is pinned too, and the plain column is not.
    expect(within(table).getByText("Actions").closest("th")!.className).toMatch(/sticky/);
    expect(within(table).getByText("Console 1").closest("td")!.className).not.toMatch(/sticky/);
  });

  it("stacks rows as cards below the breakpoint, every action still reachable", () => {
    setNarrow(true);
    render(<DataTable caption="Sessions" columns={columns} data={data} getRowId={(r) => r.id} />);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const cards = screen.getByTestId("data-table-cards");
    expect(within(cards).getAllByRole("listitem")).toHaveLength(2);
    expect(within(cards).getAllByText("Name")).toHaveLength(2);
    expect(within(cards).getByRole("button", { name: "Complete Console 1" })).toBeInTheDocument();
    expect(within(cards).getByRole("button", { name: "Complete PC 2" })).toBeInTheDocument();
  });

  it("lets a screen supply its own card with mobileCard", () => {
    setNarrow(true);
    render(<DataTable caption="Sessions" columns={columns} data={data} getRowId={(r) => r.id} mobileCard={(r) => <p>Custom {r.name}</p>} />);
    expect(screen.getByText("Custom PC 2")).toBeInTheDocument();
  });
});
