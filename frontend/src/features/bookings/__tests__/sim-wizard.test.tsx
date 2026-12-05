import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BookingWizardScreen, accessoryLimit, toggleAccessory } from "../BookingWizardScreen";
import { ConfirmPaymentDialog } from "../ConfirmPaymentDialog";
import { renderScreen } from "./harness";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock);

const proto = Element.prototype as unknown as Record<string, unknown>;
proto.hasPointerCapture ??= () => false;
proto.setPointerCapture ??= () => undefined;
proto.releasePointerCapture ??= () => undefined;
proto.scrollIntoView ??= () => undefined;

describe("accessory limit helpers", () => {
  it("defaults to 1 and accepts 0 or more", () => {
    expect(accessoryLimit(undefined)).toBe(1);
    expect(accessoryLimit(0)).toBe(0);
    expect(accessoryLimit(3)).toBe(3);
    expect(accessoryLimit(-1)).toBe(1);
  });
  it("never goes over the limit", () => {
    expect(toggleAccessory([], "a", true, 2)).toEqual(["a"]);
    expect(toggleAccessory(["a"], "b", true, 2)).toEqual(["a", "b"]);
    expect(toggleAccessory(["a", "b"], "c", true, 2)).toEqual(["a", "b"]);
    expect(toggleAccessory(["a", "b"], "a", false, 2)).toEqual(["b"]);
    expect(toggleAccessory(["a"], "b", true, 0)).toEqual(["a"]);
  });
});

describe("walk-in wizard with bundles", () => {
  it("lists a bundle in the station dropdown, locks the players and quotes the bundle price", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<div />);
    await api.resources.create("v-1", "bundles", { name: "PC duo", stationIds: ["st-5", "st-6"], playerCount: 2, ratePerHourMinor: 40000, halfHourPriceMinor: null, allowAccessory: false }, { idempotencyKey: "b1" });
    await renderScreen(<BookingWizardScreen />, { wrap: () => api });
    await user.type(screen.getByLabelText(/Find customer/), "Asha{Enter}");
    await screen.findByText(/Step 2 of 2/);
    await user.click(screen.getByRole("combobox", { name: /^Station/ }));
    await user.click(await screen.findByRole("option", { name: /PC duo \(bundle, 2 players\)/ }));
    expect(screen.getByLabelText(/Number of players/)).toHaveValue(2);
    expect(screen.getByLabelText(/Number of players/)).toHaveAttribute("readonly");
    await user.click(screen.getByRole("combobox", { name: /^Game/ }));
    await user.click(await screen.findByRole("option", { name: "Tactical Squad" }));
    const quote = await screen.findByRole("group", { name: "Itemized quote" }, { timeout: 4000 });
    expect(quote).toHaveTextContent("400.00");
    expect(screen.getByText("This bundle does not allow accessories.")).toBeInTheDocument();
  });
});

describe("late UPI confirmation", () => {
  it("says the payment was recorded when the booking had already been released", async () => {
    const user = userEvent.setup();
    await renderScreen(<ConfirmPaymentDialog bookingId="bk-4" open onOpenChange={() => {}} />, {
      wrap: (api) => ({ ...api, bookings: { ...api.bookings, confirmPayment: async (v, id, _i, m) => ({ ...(await api.bookings.get(v, id)), outcome: "recorded_released" as const, shiftUid: null, refund: null, forfeiture: null, ...(m ? {} : {}) }) } }),
    });
    const dialog = await screen.findByRole("dialog", { name: "Confirm payment" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Confirm payment" })).toBeEnabled());
    await user.type(within(dialog).getByLabelText(/UTR number/), "UTRLATE123");
    await user.click(within(dialog).getByRole("button", { name: "Confirm payment" }));
    expect(await screen.findByText("Payment recorded, booking already released")).toBeInTheDocument();
  });
});
