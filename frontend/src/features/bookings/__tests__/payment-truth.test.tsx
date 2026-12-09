import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ApiClient } from "@/lib/api";
import type { Booking, InvoiceDocument } from "@/lib/api/schemas";
import { DocumentView } from "@/features/documents/DocumentView";
import { InvoicesScreen } from "@/features/documents/InvoicesScreen";
import { BookingStatusBadges } from "../BookingStatusBadges";
import { BookingDetailScreen } from "../BookingDetailScreen";
import { BookingsListScreen } from "../BookingsListScreen";
import { renderScreen } from "./harness";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock);

const inr = (n: number) => ({ amountMinor: String(n), currency: "INR" });
const T = "2026-03-01T10:00:00.000Z";
const pay = (o: Record<string, unknown>) => ({
  id: "p-1", method: "cash", state: "captured", amount: inr(7500), utr: null, note: null, capturedAt: T, voidedAt: null, voidReason: null, version: 1, receiptId: null, receiptNumber: "RCT-1", voidable: true, ...o,
});
const doc = (o: Partial<InvoiceDocument> = {}): InvoiceDocument => ({
  id: "doc-1", number: "INV-2026-000001", kind: "invoice", amount: inr(15000), total: inr(15000), issuedAt: T, customerId: "c-1", customer: { id: "c-1", displayName: "Asha" }, bookingId: "bk-2", membershipId: null,
  paymentId: null, refundId: null, correctsInvoiceId: null, lines: [{ lineNo: 1, description: "Console 1, 60 min", amount: inr(15000) }], tax: null, taxInclusive: true, reason: null, reference: "BMZ-1", relatedInvoiceNumber: null,
  printable: { contentType: "text/plain", text: "INV-2026-000001\n\nPaid by\nCash INR 75.00\nUPI INR 75.00 (UTR UTR111222)" }, venue: { name: "Zone", taxRegistrationNumber: null },
  payments: [pay({ id: "p-1" }), pay({ id: "p-2", method: "upi", utr: "UTR111222", receiptNumber: "RCT-2" })] as InvoiceDocument["payments"], paid: inr(15000), balanceDue: inr(0), paymentsAsOf: T, ...o,
});
const unpaid = (b: Booking): Booking => ({ ...b, state: "confirmed", payment: { confirmed: false, status: "unpaid", utr: null, note: null, claimedUtr: null, method: "cash" } });

describe("the invoice shows how it was paid", () => {
  it("DocumentView lists each payment with method and UTR, then paid and balance due", async () => {
    await renderScreen(<DocumentView doc={doc()} />);
    const section = await screen.findByRole("region", { name: "Payments" });
    const lines = within(section).getAllByTestId("payment-line");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveTextContent("Cash");
    expect(lines[1]).toHaveTextContent("UPI");
    expect(lines[1]).toHaveTextContent("UTR UTR111222");
    expect(within(section).getByTestId("invoice-paid")).toHaveTextContent("150");
    expect(within(section).getByTestId("invoice-balance-due")).toHaveTextContent("0");
    expect(screen.getByRole("region", { name: "Printable text" })).toHaveTextContent("Paid by");
  });

  it("a voided payment stays visible with its reason but is struck through and not in the paid total", async () => {
    const d = doc({ payments: [pay({ id: "p-1" }), pay({ id: "p-2", method: "upi", state: "voided", voidable: false, voidedAt: T, voidReason: "Transfer never arrived" })] as InvoiceDocument["payments"], paid: inr(7500), balanceDue: inr(7500) });
    await renderScreen(<DocumentView doc={d} />);
    const voided = (await screen.findAllByTestId("payment-line")).find((l) => l.getAttribute("data-state") === "voided")!;
    expect(voided).toHaveTextContent("Transfer never arrived");
    expect(voided.querySelector(".line-through")).not.toBeNull();
    expect(screen.getByTestId("invoice-paid")).toHaveTextContent("75");
    expect(screen.getByTestId("invoice-balance-due")).toHaveTextContent("75");
  });

  it("receipts and credit notes (no payments) get no Payments section", async () => {
    await renderScreen(<DocumentView doc={doc({ kind: "receipt", payments: null, paid: null, balanceDue: null, paymentsAsOf: null })} />);
    await screen.findByRole("article");
    expect(screen.queryByRole("region", { name: "Payments" })).toBeNull();
  });

  it("the Invoices screen detail panel shows the Payments section", async () => {
    const wrap = (api: ApiClient): ApiClient => ({ ...api, documents: { ...api.documents, get: async () => doc() } });
    await renderScreen(<InvoicesScreen />, { search: "detail=doc-1", wrap });
    const section = await screen.findByRole("region", { name: "Payments" });
    expect(within(section).getAllByTestId("payment-line")).toHaveLength(2);
  });
});

describe("a booking never reads Confirmed while the money has not arrived", () => {
  it("BookingStatusBadges: confirmed and unpaid is Booked + Unpaid; confirmed and paid stays Confirmed + Paid; pending is Awaiting confirmation", () => {
    const { rerender } = render(<BookingStatusBadges booking={{ state: "confirmed", payment: { confirmed: false, status: "unpaid", utr: null, note: null } }} />);
    expect(screen.getByText("Booked")).toBeInTheDocument();
    expect(screen.getByText("Unpaid")).toBeInTheDocument();
    expect(screen.queryByText("Confirmed")).toBeNull();
    rerender(<BookingStatusBadges booking={{ state: "confirmed", payment: { confirmed: false, status: "part_paid", utr: null, note: null } }} />);
    expect(screen.getByText("Booked")).toBeInTheDocument();
    expect(screen.getByText("Part paid")).toBeInTheDocument();
    rerender(<BookingStatusBadges booking={{ state: "confirmed", payment: { confirmed: true, status: "paid", utr: null, note: null } }} />);
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument();
    rerender(<BookingStatusBadges booking={{ state: "pending_payment", payment: { confirmed: false, status: "awaiting_confirmation", utr: null, note: null } }} />);
    expect(screen.getByText("Awaiting confirmation")).toBeInTheDocument();
    rerender(<BookingStatusBadges booking={{ state: "no_show", payment: { confirmed: false, status: "unpaid", utr: null, note: null } }} />);
    expect(screen.getByText("No-show")).toBeInTheDocument();
    expect(screen.getByText("Unpaid")).toBeInTheDocument();
  });

  it("the bookings list shows Booked and an Unpaid payment badge, never Confirmed", async () => {
    const wrap = (api: ApiClient): ApiClient => ({ ...api, bookings: { ...api.bookings, list: async (...a: Parameters<ApiClient["bookings"]["list"]>) => { const r = await api.bookings.list(...a); return { ...r, items: r.items.map(unpaid) }; } } });
    await renderScreen(<BookingsListScreen />, { wrap });
    const table = await screen.findByRole("table", { name: "Bookings" });
    expect(within(table).getAllByText("Booked").length).toBeGreaterThan(0);
    expect(within(table).getAllByText("Unpaid").length).toBeGreaterThan(0);
    expect(within(table).queryByText("Confirmed")).toBeNull();
  });

  it("the booking detail shows the same pair next to Status", async () => {
    const wrap = (api: ApiClient): ApiClient => ({ ...api, bookings: { ...api.bookings, get: async (...a: Parameters<ApiClient["bookings"]["get"]>) => { const r = await api.bookings.get(...a); return { ...r, booking: unpaid(r.booking) }; } } });
    await renderScreen(<BookingDetailScreen id="bk-2" />, { wrap });
    const status = (await screen.findByText("Status")).closest("div")!;
    expect(status).toHaveTextContent("Booked");
    expect(status).toHaveTextContent("Unpaid");
    expect(status).not.toHaveTextContent("Confirmed");
  });
});
