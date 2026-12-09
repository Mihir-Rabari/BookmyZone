import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "@/lib/api/client";
import { createMockTransport } from "@/lib/api/mock";
import { renderWithMock, sessionMock } from "../payments/test-harness";

vi.mock("@/lib/auth/session", () => sessionMock());

import { BookingBillingPanel } from "./BookingBillingPanel";
import { summarizePayment } from "./payment-summary";

/** The mock seed is deterministic: a separate instance names a booking whose manual payment can be marked unpaid. */
async function voidableBooking() {
  const api = createApiClient(createMockTransport({ authenticated: true }));
  const list = await api.payments.list("v-1");
  for (const p of list.items) {
    if (p.status !== "captured" || p.method === "razorpay" || !p.bookingId) continue;
    const inv = await api.documents.forBooking("v-1", p.bookingId);
    const target = inv.payments.find((x) => x.voidable);
    if (target) return { bookingId: p.bookingId, paymentId: target.id, before: inv };
  }
  throw new Error("the mock seed has no manual payment");
}

describe("Mark unpaid on the booking page (issue #18)", () => {
  it("asks only for an optional reason (no customer code) and reverses the payment even with none", async () => {
    const user = userEvent.setup();
    const { bookingId, paymentId, before } = await voidableBooking();
    const { real } = renderWithMock(<BookingBillingPanel bookingId={bookingId} />);
    const voidPayment = vi.spyOn(real.documents, "voidPayment");
    const lines = await screen.findAllByTestId("payment-line");
    expect(lines.length).toBeGreaterThan(0);
    const button = (await screen.findAllByRole("button", { name: /unpaid$/ }))[0];
    await user.click(button);

    const dialog = await screen.findByRole("dialog", { name: "Mark payment unpaid" });
    // not the generic resolve dialog and no check-in code field
    expect(within(dialog).queryByLabelText(/code/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/customer code/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(dialog).getByText(/receipt already issued is not changed/i)).toBeInTheDocument();

    expect(within(dialog).getByLabelText("Reason (optional)")).toBeInTheDocument();

    // a reason is never mandatory: submitting with it empty works
    await user.click(within(dialog).getByRole("button", { name: "Mark unpaid" }));
    await waitFor(() => expect(voidPayment).toHaveBeenCalledTimes(1));
    expect(voidPayment.mock.calls[0][1]).toBe(before.payments.find((p) => p.voidable)!.id);
    expect(voidPayment.mock.calls[0][2]).toEqual({});
    expect(voidPayment.mock.calls[0][3]).toMatchObject({ idempotencyKey: expect.any(String) });

    // the payment stays in the list as marked unpaid, with the reason, and the due went up
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Mark payment unpaid" })).not.toBeInTheDocument());
    const voided = (await screen.findAllByTestId("payment-line")).find((l) => l.getAttribute("data-state") === "voided");
    expect(voided).toBeTruthy();
    const after = await real.documents.forBooking("v-1", bookingId);
    expect(after.payments.find((p) => p.id === paymentId)).toMatchObject({ state: "voided", voidable: false, voidReason: null });
    expect(BigInt(after.balance.due.amountMinor)).toBeGreaterThan(BigInt(before.balance.due.amountMinor));
    expect(after.receipts.map((r) => r.id)).toEqual(before.receipts.map((r) => r.id)); // receipts stay as issued
  });

  it("keeps a typed reason, trimmed, on the voided payment", async () => {
    const user = userEvent.setup();
    const { bookingId } = await voidableBooking();
    const { real } = renderWithMock(<BookingBillingPanel bookingId={bookingId} />);
    const voidPayment = vi.spyOn(real.documents, "voidPayment");
    await user.click((await screen.findAllByRole("button", { name: /unpaid$/ }))[0]);
    const dialog = await screen.findByRole("dialog", { name: "Mark payment unpaid" });
    await user.type(within(dialog).getByLabelText(/^Reason/), "  Typed against the wrong booking  ");
    await user.click(within(dialog).getByRole("button", { name: "Mark unpaid" }));
    await waitFor(() => expect(voidPayment).toHaveBeenCalledTimes(1));
    expect(voidPayment.mock.calls[0][2]).toEqual({ reason: "Typed against the wrong booking" });
    const voided = (await screen.findAllByTestId("payment-line")).find((l) => l.getAttribute("data-state") === "voided");
    expect(voided).toHaveTextContent("Typed against the wrong booking");
  });

  it("shows the server's refusal and keeps the dialog open", async () => {
    const user = userEvent.setup();
    const { bookingId } = await voidableBooking();
    const { real } = renderWithMock(<BookingBillingPanel bookingId={bookingId} />);
    const { ApiError } = await import("@/lib/api");
    vi.spyOn(real.documents, "voidPayment").mockRejectedValue(new ApiError({ status: 409, code: "PAYMENT_STATE_CONFLICT", message: "This payment was already refunded and cannot be marked unpaid" }));
    await user.click((await screen.findAllByRole("button", { name: /unpaid$/ }))[0]);
    const dialog = await screen.findByRole("dialog", { name: "Mark payment unpaid" });
    await user.type(within(dialog).getByLabelText(/^Reason/), "mistake");
    await user.click(within(dialog).getByRole("button", { name: "Mark unpaid" }));
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Mark payment unpaid" })).toBeInTheDocument();
  });

  it("offers no Mark unpaid on a gateway payment", async () => {
    const { bookingId } = await voidableBooking();
    // the server marks a gateway payment (or one with a refund) as not voidable
    renderWithMock(<BookingBillingPanel bookingId={bookingId} />, (c) => ({
      ...c,
      documents: {
        ...c.documents,
        forBooking: async (v, id, o) => {
          const inv = await c.documents.forBooking(v, id, o);
          return { ...inv, payments: inv.payments.map((p) => ({ ...p, method: "razorpay" as const, voidable: false })) };
        },
      },
    }));
    expect((await screen.findAllByTestId("payment-line")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /unpaid$/ })).not.toBeInTheDocument();
  });
});

describe("payment state from the invoice balance (issue #21)", () => {
  const m = (n: number) => ({ amountMinor: String(n), currency: "INR" });
  const bal = (billed: number, paid: number, credited = 0) => ({ billed: m(billed), paid: m(paid), credited: m(credited), due: m(Math.max(0, billed - credited - paid)) });
  it("is Paid only when nothing is due", () => {
    expect(summarizePayment(bal(30000, 30000))).toEqual({ state: "paid", label: "Paid" });
    expect(summarizePayment(bal(30000, 20000))).toEqual({ state: "part_paid", label: "Part paid" });
    expect(summarizePayment(bal(30000, 0))).toEqual({ state: "unpaid", label: "Unpaid" });
    expect(summarizePayment(bal(0, 0))).toEqual({ state: "nothing_due", label: "Nothing to pay" });
    // a credit note that covers the whole bill leaves nothing due, even with no money kept
    expect(summarizePayment(bal(30000, 0, 30000)).state).toBe("nothing_due");
  });
});
