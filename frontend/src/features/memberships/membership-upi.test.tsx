import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderScreen } from "@/features/bookings/__tests__/harness";
import { AttentionScreen } from "@/features/attention/AttentionScreen";
import { MembershipDetailScreen } from "./MembershipDetailScreen";
import { ConfirmMembershipUpiDialog } from "./ConfirmMembershipUpiDialog";

vi.mock("next/navigation", async () => (await import("@/features/bookings/__tests__/nav-mock")).navigationMock);

type Api = Awaited<ReturnType<typeof renderScreen>>["api"];

async function upiMembership(api: Api, key: string) {
  const plans = await api.resources.list("v-1", "membership-plans", { status: "active", limit: 10 });
  return api.customers.addMembership("v-1", "c-1", { planVersionId: plans.items[0].id, startAt: new Date().toISOString(), paymentMethod: "upi" }, { idempotencyKey: key });
}

describe("membership UPI confirmation", () => {
  it("creates a membership that waits for a UTR", async () => {
    const { api } = await renderScreen(<div />);
    expect((await upiMembership(api, "m1")).status).toBe("pending_payment");
  });

  it("confirms with or without a UTR (it is optional for staff) and activates the membership", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<div />);
    const m = await upiMembership(api, "m2");
    const { api: api2 } = await renderScreen(<ConfirmMembershipUpiDialog membershipId={m.id} open onOpenChange={() => {}} />, { wrap: () => api });
    const dialog = await screen.findByRole("dialog", { name: "Confirm membership payment" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Confirm payment" })).toBeEnabled());
    await user.type(within(dialog).getByLabelText(/UTR number/), "ab-1");
    await user.click(within(dialog).getByRole("button", { name: "Confirm payment" }));
    expect(await within(dialog).findByText(/Enter the UTR/)).toBeInTheDocument(); // a UTR that is typed must still be well formed
    expect((await api2.memberships.get("v-1", m.id)).status).toBe("pending_payment");
    await user.clear(within(dialog).getByLabelText(/UTR number/));
    await user.click(within(dialog).getByRole("button", { name: "Confirm payment" }));
    await waitFor(async () => expect((await api2.memberships.get("v-1", m.id)).status).toBe("active"));
  });

  it("shows the duplicate UTR error", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<div />);
    const a = await upiMembership(api, "m3");
    const b = await upiMembership(api, "m4");
    await api.memberships.confirmUpi("v-1", a.id, { utr: "DUPUTR123" }, { idempotencyKey: "c3" });
    await renderScreen(<ConfirmMembershipUpiDialog membershipId={b.id} open onOpenChange={() => {}} />, { wrap: () => api });
    const dialog = await screen.findByRole("dialog", { name: "Confirm membership payment" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Confirm payment" })).toBeEnabled());
    await user.type(within(dialog).getByLabelText(/UTR number/), "DUPUTR123");
    await user.click(within(dialog).getByRole("button", { name: "Confirm payment" }));
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
  });
});

describe("membership detail", () => {
  it("hides autopay consent and renewal buttons, shows Confirm UTR while awaiting", async () => {
    const { api } = await renderScreen(<div />);
    const m = await upiMembership(api, "m5");
    await renderScreen(<MembershipDetailScreen id={m.id} />, { wrap: () => api });
    expect(await screen.findByRole("button", { name: "Confirm UTR" })).toBeInTheDocument();
    expect(screen.queryByText(/Autopay consent/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Renew membership/ })).not.toBeInTheDocument();
  });
});

describe("expiring today in the mock", () => {
  it("lists only memberships ending today with expiringWithinDays=0", async () => {
    const { api } = await renderScreen(<div />);
    const all = await api.memberships.list("v-1", {});
    const today = await api.memberships.list("v-1", { expiringWithinDays: 0 });
    expect(today.items.every((m) => m.expiringToday === true)).toBe(true);
    expect(today.items.length).toBeLessThanOrEqual(all.items.length);
  });
});

describe("attention kinds", () => {
  it("renders the new kinds with their actions", async () => {
    await renderScreen(<AttentionScreen />, {
      wrap: (api) => ({
        ...api,
        attention: {
          ...api.attention,
          list: async () => ({
            nextCursor: null,
            items: [
              { id: "a1", version: 1, kind: "membership_upi_unconfirmed" as const, state: "open" as const, bookingId: null, membershipId: "cm-1", customerName: "Asha", stationName: null, openedAt: "2030-01-01T10:00:00.000Z", allocationReleased: false, shiftAllowanceRemaining: 0, summary: "s" },
              { id: "a2", version: 1, kind: "membership_expiring" as const, state: "open" as const, bookingId: null, membershipId: "cm-2", customerName: "Ravi", stationName: null, openedAt: "2030-01-01T10:00:00.000Z", allocationReleased: false, shiftAllowanceRemaining: 0, summary: "s" },
              { id: "a3", version: 1, kind: "payment_for_released_booking" as const, state: "open" as const, bookingId: "bk-1", customerName: "Imran", stationName: "PC 2", openedAt: "2030-01-01T10:00:00.000Z", allocationReleased: true, shiftAllowanceRemaining: 1, summary: "s" },
            ],
          }),
        },
      }),
    });
    expect(await screen.findByText(/Membership UPI not confirmed: Asha/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm UTR" })).toBeInTheDocument();
    expect(screen.getByText(/Membership expiring: Ravi/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Open membership" })).toHaveLength(2);
    expect(screen.getByText(/Payment for a released booking: Imran/)).toBeInTheDocument();
  });
});
