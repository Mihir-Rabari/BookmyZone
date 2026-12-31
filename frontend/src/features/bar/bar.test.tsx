import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render as rtlRender, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";

const { api } = vi.hoisted(() => {
  const money = (n: number) => ({ amountMinor: String(n), currency: "INR" });
  const item = { id: "i1", version: 1, name: "Cold coffee", price: money(5000), stockQty: 3, active: true };
  const order = { id: "o1", version: 1, bookingId: "b1", bookingReference: "BMZ-1", customerName: "Asha", stationLabel: "PS5 01", source: "customer", state: "placed", total: money(10000), lines: [{ itemId: "i1", name: "Cold coffee", qty: 2, unitPrice: money(5000) }], createdAt: "2026-12-06T10:00:00.000Z", servedAt: null };
  const tab = { bookingId: "b1", ordered: money(10000), paid: money(0), due: money(10000), orders: [order], payments: [] };
  const api = {
    items: vi.fn(async () => ({ items: [item] })),
    orders: vi.fn(async () => ({ items: [order], openCount: 1 })),
    tab: vi.fn(async () => tab),
    serve: vi.fn(async () => ({ ...order, state: "served" })),
    cancel: vi.fn(),
    createItem: vi.fn(async () => item),
    updateItem: vi.fn(),
    deleteItem: vi.fn(async () => ({ ...item, active: false, archivedAt: "2026-12-21T12:00:00.000Z" })),
    changeStock: vi.fn(async () => ({ ...item, stockQty: 13 })),
    createOrder: vi.fn(),
    settle: vi.fn(async () => ({ ...tab, due: money(0), paid: money(10000) })),
  };
  return { api };
});
vi.mock("@/lib/api/bar", () => ({ createBarApi: () => api }));
vi.mock("@/lib/auth/session", () => ({
  useSession: () => ({ can: () => true, session: { user: { name: "A" }, venues: [{ id: "v-1", name: "Zone", timezone: "Asia/Kolkata" }] }, venueId: "v-1" }),
  useVenueId: () => "v-1",
  useVenue: () => ({ id: "v-1", name: "Zone", timezone: "Asia/Kolkata", currency: "INR" }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/bar", useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/layout/screen-frame", () => ({ ScreenFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/lib/query/hooks", () => ({ useBookings: () => ({ data: { items: [] } }) }));

import { BarScreen } from "./BarScreen";
import { BookingBarPanel } from "./BookingBarPanel";

const render = (ui: ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>{ui}</ToastProvider></QueryClientProvider>);
beforeEach(() => Object.values(api).forEach((f) => f.mockClear()));

describe("bar screen", () => {
  it("shows open orders and serves one", async () => {
    const user = userEvent.setup();
    render(<BarScreen />);
    const card = await screen.findByTestId("bar-order-o1");
    expect(card).toHaveTextContent("PS5 01: Asha");
    expect(card).toHaveTextContent("2 x Cold coffee");
    await user.click(within(card).getByRole("button", { name: /Serve/ }));
    await waitFor(() => expect(api.serve).toHaveBeenCalledWith("o1", 1));
  });

  it("lists the menu with stock and adds stock", async () => {
    const user = userEvent.setup();
    render(<BarScreen />);
    await user.click(await screen.findByRole("tab", { name: /Menu and stock/ }));
    const table = await screen.findByRole("table", { name: "Bar menu" });
    expect(table).toHaveTextContent("Cold coffee");
    await user.click(within(table).getByRole("button", { name: "Add stock for Cold coffee" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Quantity added/), "10");
    await user.click(within(dialog).getByRole("button", { name: "Update stock" }));
    await waitFor(() => expect(api.changeStock).toHaveBeenCalledWith("i1", { delta: 10, reason: "restock" }));
  });

  it("adds an item with a price in rupees", async () => {
    const user = userEvent.setup();
    render(<BarScreen />);
    await user.click(await screen.findByRole("tab", { name: /Menu and stock/ }));
    await user.click(await screen.findByRole("button", { name: /Add item/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Name/), "Chips");
    await user.type(within(dialog).getByLabelText(/Price/), "20.50");
    await user.click(within(dialog).getByRole("button", { name: "Add item" }));
    await waitFor(() => expect(api.createItem).toHaveBeenCalledWith({ name: "Chips", priceMinor: "2050", stockQty: 0 }));
  });

  it("deletes a menu item after confirmation", async () => {
    const user = userEvent.setup();
    render(<BarScreen />);
    await user.click(await screen.findByRole("tab", { name: /Menu and stock/ }));
    const table = await screen.findByRole("table", { name: "Bar menu" });
    await user.click(within(table).getByRole("button", { name: "Delete Cold coffee" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.deleteItem).toHaveBeenCalledWith("i1", 1));
  });
});

describe("bar tab on a booking", () => {
  it("shows the amount due and marks it paid with an optional UTR", async () => {
    const user = userEvent.setup();
    render(<BookingBarPanel bookingId="b1" state="live" />);
    const panel = await screen.findByTestId("bar-panel");
    expect(panel).toHaveTextContent("due");
    await user.click(within(panel).getByRole("button", { name: "Mark paid" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark paid" }));
    await waitFor(() => expect(api.settle).toHaveBeenCalledWith("b1", { method: "cash", amountMinor: "10000" }));
  });

  it("is absent before the session starts", () => {
    render(<BookingBarPanel bookingId="b1" state="confirmed" />);
    expect(screen.queryByTestId("bar-panel")).not.toBeInTheDocument();
  });
});
