import { act, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiClient } from "@/lib/api";
import type { BookingInvoice, BookingPayment, HoldItem } from "@/lib/api/schemas";
import { BookingDetailScreen } from "../BookingDetailScreen";
import { CheckoutHoldsList, holdRemainingSeconds } from "../CheckoutHolds";
import { renderScreen } from "./harness";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock);

const inr = (n: number) => ({ amountMinor: String(n), currency: "INR" });
const T = "2026-03-01T10:00:00.000Z";
const pay = (o: Partial<BookingPayment>): BookingPayment => ({
  id: "p-1", method: "cash", state: "captured", amount: inr(10000), utr: null, note: null, capturedAt: T, voidedAt: null, voidReason: null, version: 1, receiptId: null, receiptNumber: null, voidable: true, ...o,
});
const bundle = (payments: BookingPayment[], billed: number, paid: number): BookingInvoice => ({
  bookingId: "bk-2", invoice: null, supplementaryInvoices: [], receipts: [], creditNotes: [], payments,
  balance: { billed: inr(billed), paid: inr(paid), credited: inr(0), due: inr(billed - paid) },
});
/** Replaces the booking's invoice bundle, so the summary is driven by the balance and payments given. */
const withInvoice = (inv: BookingInvoice) => (api: ApiClient): ApiClient => ({ ...api, documents: { ...api.documents, forBooking: async () => inv } });

describe("payment summary of the booking page (issue #21)", () => {
  it("shows Part paid with the amounts while a balance is due, never just Confirmed, and lists every payment", async () => {
    const inv = bundle(
      [pay({ id: "p-1", method: "cash", amount: inr(10000) }), pay({ id: "p-2", method: "upi", amount: inr(5000), utr: "UTR998877", capturedAt: "2026-03-01T11:30:00.000Z" })],
      30000,
      15000,
    );
    await renderScreen(<BookingDetailScreen id="bk-2" />, { wrap: withInvoice(inv) });
    const summary = await screen.findByTestId("payment-summary");
    expect(summary).toHaveTextContent("Part paid");
    expect(summary).toHaveAttribute("data-state", "part_paid");
    expect(summary.parentElement).toHaveTextContent(/Paid .*150.* of .*300.*, due .*150/);
    expect(summary.closest("div")).not.toHaveTextContent("Confirmed");
    const lines = within(screen.getAllByRole("list", { name: "Payments" })[0]).getAllByTestId("payment-line");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveTextContent("Cash");
    expect(lines[1]).toHaveTextContent("UPI");
    expect(lines[1]).toHaveTextContent("UTR UTR998877");
  });

  it("shows Unpaid when nothing was paid and Paid when nothing is due", async () => {
    await renderScreen(<BookingDetailScreen id="bk-2" />, { wrap: withInvoice(bundle([], 30000, 0)) });
    expect(await screen.findByTestId("payment-summary")).toHaveTextContent("Unpaid");
    expect(screen.getAllByText("No payments recorded.").length).toBeGreaterThan(0);
  });

  it("shows Paid for a settled booking and keeps a voided payment visible but not counted", async () => {
    const inv = bundle([pay({ id: "p-1", amount: inr(30000) }), pay({ id: "p-2", amount: inr(500), state: "voided", voidable: false, voidedAt: T, voidReason: "Wrong booking" })], 30000, 30000);
    await renderScreen(<BookingDetailScreen id="bk-2" />, { wrap: withInvoice(inv) });
    const summary = await screen.findByTestId("payment-summary");
    expect(summary).toHaveTextContent("Paid");
    expect(summary).toHaveAttribute("data-state", "paid");
    const voided = screen.getAllByTestId("payment-line").find((l) => l.getAttribute("data-state") === "voided")!;
    expect(voided).toHaveTextContent("Marked unpaid");
    expect(voided).toHaveTextContent("Wrong booking");
  });
});

describe("checkout holds with a live countdown (issue #19)", () => {
  afterEach(() => vi.useRealTimers());

  const hold = (o: Partial<HoldItem> = {}): HoldItem => ({
    id: "q-1", kind: "checkout", bookingId: null, bookingReference: null, state: "active", expiresAt: "2026-03-01T10:07:00.000Z", version: 1,
    quoteId: "q-1", customerName: "Chitra", stationLabel: "Console 2", startAt: "2026-03-01T14:00:00.000Z", endAt: "2026-03-01T15:00:00.000Z", total: inr(15000), ...o,
  });

  it("measures the time left on the server clock", () => {
    expect(holdRemainingSeconds("2026-03-01T10:07:00.000Z", Date.parse("2026-03-01T10:00:00.000Z"))).toBe(420);
    expect(holdRemainingSeconds("2026-03-01T10:07:00.000Z", Date.parse("2026-03-01T10:08:00.000Z"))).toBe(0);
  });

  it("lists who is in checkout and counts down to zero, after which the hold disappears", () => {
    vi.useFakeTimers({ now: new Date("2026-03-01T10:00:30.000Z") });
    const onLapsed = vi.fn();
    // the read happened at 10:00:00 server time; the device clock is 30 s further on, which the timer must not mix up
    render(<CheckoutHoldsList items={[hold()]} serverNow="2026-03-01T10:00:00.000Z" dataUpdatedAt={Date.now()} timezone="Asia/Kolkata" onLapsed={onLapsed} />);
    expect(screen.getByText("Chitra")).toBeInTheDocument();
    expect(screen.getByText(/Console 2/)).toBeInTheDocument();
    expect(screen.getByTestId("hold-remaining")).toHaveTextContent("7:00 left");
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByTestId("hold-remaining")).toHaveTextContent("6:55 left");
    act(() => { vi.advanceTimersByTime(6 * 60_000); });
    expect(screen.getByTestId("hold-remaining")).toHaveTextContent("0:55 left");
    expect(onLapsed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(56_000); });
    expect(screen.queryByText("Chitra")).not.toBeInTheDocument();
    expect(screen.getByText("Nobody is in checkout right now.")).toBeInTheDocument();
    expect(onLapsed).toHaveBeenCalled();
  });
});
