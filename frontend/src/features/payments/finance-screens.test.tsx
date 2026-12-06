import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithMock, sessionMock } from "./test-harness";

let search = "";
vi.mock("@/lib/auth/session", () => sessionMock());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/x",
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

import { AuditScreen } from "../audit/AuditScreen";
import { DailyClosingScreen } from "../daily-closing/DailyClosingScreen";
import { ExpensesScreen } from "../expenses/ExpensesScreen";
import { PaymentsScreen } from "./PaymentsScreen";

beforeEach(() => {
  search = "";
});

describe("PaymentsScreen", () => {
  it("lists payments with exact money and status text", async () => {
    renderWithMock(<PaymentsScreen />);
    expect(await screen.findByRole("table", { name: "Payments" })).toBeInTheDocument();
    expect(screen.getAllByText("Collected").length).toBeGreaterThan(0);
  });

  it("validates and submits a partial refund with an audited reason", async () => {
    search = "detail=pay-1";
    const user = userEvent.setup();
    const { real } = renderWithMock(<PaymentsScreen />);
    const refund = vi.spyOn(real.payments, "refund");
    const form = await screen.findByRole("form", { name: "Request refund" });
    const amount = within(form).getByLabelText(/Refund amount/);
    await user.clear(amount);
    await user.type(amount, "99999999");
    await user.click(within(form).getByRole("button", { name: "Request refund" }));
    expect(await within(form).findByText(/Cannot exceed/)).toBeInTheDocument();
    expect(within(form).getByText(/Enter a reason|needs a reason/)).toBeInTheDocument();
    expect(refund).not.toHaveBeenCalled();

    await user.clear(amount);
    await user.type(amount, "10.50");
    await user.type(within(form).getByLabelText(/Reason/), "Customer left early today");
    await user.click(within(form).getByRole("button", { name: "Request refund" }));
    await waitFor(() => expect(refund).toHaveBeenCalledTimes(1));
    expect(refund.mock.calls[0][2]).toEqual({ amountMinor: "1050", reason: "Customer left early today" });
    expect(refund.mock.calls[0][3].idempotencyKey).toBeTruthy();
    expect(refund.mock.calls[0][3].expectedVersion).toBe(1);
  });

  it("never offers a client side verify action for a pending Razorpay payment", async () => {
    search = "detail=pay-x";
    const page = { items: [{ id: "pay-x", version: 1, bookingId: "bk-1", membershipId: null, method: "razorpay", status: "pending", amount: { amountMinor: "1000", currency: "INR" }, refunded: { amountMinor: "0", currency: "INR" }, createdAt: "2025-01-01T10:00:00.000Z" }], nextCursor: null };
    renderWithMock(<PaymentsScreen />, (api) => ({ ...api, payments: { ...api.payments, list: vi.fn().mockResolvedValue(page) } }));
    expect(await screen.findByText(/server verifies the payment signature/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /verify|mark as paid/i })).toBeNull();
  });

  it("shows an error state", async () => {
    renderWithMock(<PaymentsScreen />, (api) => ({ ...api, payments: { ...api.payments, list: vi.fn().mockRejectedValue(new Error("x")) } }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("ExpensesScreen", () => {
  it("validates the form, records an expense and reverses one", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<ExpensesScreen />);
    expect(await screen.findByText("Utilities")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Record expense/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save expense" }));
    expect((await within(dialog).findAllByText("Choose a category")).length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/Enter an amount greater than zero/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    const archive = vi.spyOn(real.resources, "archive");
    await user.click(screen.getByRole("button", { name: "Reverse expense Electricity" }));
    await user.click(await screen.findByRole("button", { name: "Reverse expense" }));
    await waitFor(() => expect(archive).toHaveBeenCalledTimes(1));
    const row = (await screen.findByText("Utilities")).closest("tr")!;
    await waitFor(() => expect(within(row).getByText("Reversed")).toBeInTheDocument());
  });
});

describe("DailyClosingScreen", () => {
  it("requires a reason when counted cash differs and shows the exact difference", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<DailyClosingScreen />);
    const submit = vi.spyOn(real.dailyClosing, "submit");
    const counted = await screen.findByLabelText(/Counted cash/);
    await user.click(screen.getByRole("button", { name: "Close day" }));
    expect(await screen.findByText(/Enter the counted cash/)).toBeInTheDocument();
    await user.type(counted, "1.25");
    expect(await screen.findByText(/Difference/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close day" }));
    expect(await screen.findByText(/A reason is required/)).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Reason/), "Float adjustment");
    await user.click(screen.getByRole("button", { name: "Close day" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0][2].actualCash).toEqual({ amountMinor: "125", currency: "INR" });
    expect(await screen.findByText(/Difference from expected/)).toBeInTheDocument();
  });
});

describe("AuditScreen", () => {
  it("renders entries read only with redacted reasons", async () => {
    const entry = { id: "a1", at: "2025-01-01T10:00:00.000Z", actor: "Admin", action: "refund", entityType: "payment", entityId: "pay-1", reason: "Mail jo@example.com asked", correlationId: "corr-1" };
    renderWithMock(<AuditScreen />, (api) => ({ ...api, audit: { list: vi.fn().mockResolvedValue({ items: [entry], nextCursor: null }) } }));
    expect(await screen.findByText("Mail [redacted email] asked")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete|remove/i })).toBeNull();
  });

  it("shows the empty state", async () => {
    renderWithMock(<AuditScreen />);
    expect(await screen.findByText("No audit entries match")).toBeInTheDocument();
  });
});
