import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mutate = vi.fn();
let payment: Record<string, unknown> = {};
vi.mock("@/lib/auth/session", () => ({ useSession: () => ({ can: () => true, session: { user: { name: "A" }, venues: [] }, venueId: "v-1" }), useVenueId: () => "v-1" }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/query/hooks", () => ({
  useBooking: () => ({ data: { booking: { id: "b1", version: 4, customerName: "Asha", stationName: "PS5 1", total: { amountMinor: "30000", currency: "INR" }, payment } }, error: null }),
  useVenueMutation: () => ({ mutate, isPending: false, error: null }),
}));

import { ConfirmPaymentDialog } from "./ConfirmPaymentDialog";

const render = (ui: ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
beforeEach(() => mutate.mockClear());

describe("ConfirmPaymentDialog", () => {
  it("approves a cash booking without asking for a UTR", async () => {
    payment = { confirmed: false, utr: null, note: null, method: "cash", claimedUtr: null };
    render(<ConfirmPaymentDialog bookingId="b1" open onOpenChange={() => undefined} />);
    expect(screen.queryByLabelText(/UTR number/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ bookingId: "b1", expectedVersion: 4, cash: true }), expect.anything());
  });

  it("shows the UTR the customer entered for a UPI booking and can use it", async () => {
    payment = { confirmed: false, utr: null, note: null, method: "upi", claimedUtr: "ABC123XYZ789" };
    render(<ConfirmPaymentDialog bookingId="b1" open onOpenChange={() => undefined} />);
    expect(screen.getByTestId("claimed-utr")).toHaveTextContent("ABC123XYZ789");
    await userEvent.click(screen.getByRole("button", { name: "Use this UTR" }));
    expect(screen.getByLabelText(/UTR number/)).toHaveValue("ABC123XYZ789");
    await userEvent.click(screen.getByRole("button", { name: "Confirm payment" }));
    expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ utr: "ABC123XYZ789", cash: false }), expect.anything());
  });
});
