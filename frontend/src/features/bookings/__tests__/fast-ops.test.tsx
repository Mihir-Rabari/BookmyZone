import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AttentionScreen } from "@/features/attention/AttentionScreen";
import { LiveFloorScreen } from "@/features/live-floor/LiveFloorScreen";
import { BookingsListScreen } from "../BookingsListScreen";
import { BookingWizardScreen } from "../BookingWizardScreen";
import { ConfirmPaymentDialog } from "../ConfirmPaymentDialog";
import { isoToZonedLocal } from "../time";
import { renderScreen } from "./harness";
import { pushed } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock);

// jsdom lacks these; Radix Select calls them when opened.
const proto = Element.prototype as unknown as Record<string, unknown>;
proto.hasPointerCapture ??= () => false;
proto.setPointerCapture ??= () => undefined;
proto.releasePointerCapture ??= () => undefined;
proto.scrollIntoView ??= () => undefined;

async function pick(user: ReturnType<typeof userEvent.setup>, combobox: string | RegExp, option: string | RegExp) {
  await user.click(screen.getByRole("combobox", { name: combobox }));
  await user.click(await screen.findByRole("option", { name: option }));
}

describe("walk-in wizard", () => {
  it("has two steps: customer first, then station, players, game, accessory and payment on one page", async () => {
    const user = userEvent.setup();
    await renderScreen(<BookingWizardScreen />);
    expect(screen.getByText(/Step 1 of 2: Customer/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a customer");
    await user.type(screen.getByLabelText(/Find customer/), "Asha");
    await user.click(await screen.findByRole("button", { name: /Asha Kulkarni/ }));
    expect(await screen.findByText(/Step 2 of 2/)).toBeInTheDocument();
    for (const label of [/Station/, /Number of players/, /^Game/, /Accessory/, /Payment method/, /Duration/, /Start/]) expect(screen.getAllByLabelText(label).length).toBeGreaterThan(0);
  });

  it("books a walk-in in two steps and offers only free stations", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<BookingWizardScreen />);
    await user.type(screen.getByLabelText(/Find customer/), "Asha{Enter}");
    await screen.findByText(/Step 2 of 2/);
    // Console 1 hosts the live seeded session and Console 3 is offline: neither is offered.
    await user.click(screen.getByRole("combobox", { name: /^Station/ }));
    const listbox = await screen.findByRole("listbox");
    await waitFor(() => expect(within(listbox).getAllByRole("option").length).toBeGreaterThan(0));
    expect(within(listbox).queryByRole("option", { name: /^Console 1/ })).not.toBeInTheDocument();
    expect(within(listbox).queryByRole("option", { name: /^Console 3/ })).not.toBeInTheDocument();
    await user.click(within(listbox).getByRole("option", { name: /^Console 2/ }));
    await pick(user, /^Game/, "Kart Racers");
    expect(await screen.findByRole("group", { name: "Itemized quote" }, { timeout: 4000 })).toHaveTextContent("Total");
    await user.click(screen.getByRole("button", { name: "Book" }));
    await waitFor(() => expect(pushed.some((u) => u.startsWith("/bookings/") && u !== "/bookings/new")).toBe(true));
    const list = await api.bookings.list("v-1", { stationId: "st-2" });
    // A walk-in is created AND started in one flow: it is never left "confirmed" waiting for a Start press.
    expect(list.items.some((b) => b.state === "live" && b.stationName === "Console 2" && b.id !== "bk-2")).toBe(true);
    const open = await api.attention.list("v-1", { state: "open" });
    expect(open.items.some((c) => c.stationName === "Console 2")).toBe(false);
  });

  it("offers 'Other / switch during session' in the game step: it counts as a game, is quoted without a gameId and the booking shows Other", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<BookingWizardScreen />);
    const quote = vi.spyOn(api.quotes, "create");
    await user.type(screen.getByLabelText(/Find customer/), "Asha{Enter}");
    await screen.findByText(/Step 2 of 2/);
    await user.click(screen.getByRole("combobox", { name: /^Station/ }));
    await user.click(await screen.findByRole("option", { name: /^Console 2/ }));
    await user.click(screen.getByRole("combobox", { name: /^Game/ }));
    expect(await screen.findByRole("option", { name: "Other / switch during session" })).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Other / switch during session" }));
    expect(await screen.findByRole("group", { name: "Itemized quote" }, { timeout: 4000 })).toHaveTextContent("Total");
    const asked = quote.mock.calls[quote.mock.calls.length - 1]![1];
    expect(asked).toMatchObject({ gameChoice: "other" });
    expect(asked).not.toHaveProperty("gameId");
    await user.click(screen.getByRole("button", { name: "Book" }));
    await waitFor(() => expect(pushed.some((u) => u.startsWith("/bookings/") && u !== "/bookings/new")).toBe(true));
    const made = (await api.bookings.list("v-1", { stationId: "st-2" })).items.find((b) => b.id !== "bk-2");
    expect(made).toMatchObject({ gameId: null, gameName: "Other", gameChoice: "other" });
  });

  it("lists a wheel as 'Racing wheel on Console 2' and preselects the accessory", async () => {
    const user = userEvent.setup();
    await renderScreen(<BookingWizardScreen />);
    await user.type(screen.getByLabelText(/Find customer/), "Asha{Enter}");
    await screen.findByText(/Step 2 of 2/);
    await user.click(screen.getByRole("combobox", { name: /^Station/ }));
    await user.click(await screen.findByRole("option", { name: "Racing wheel on Console 2" }));
    expect(screen.getByRole("combobox", { name: /^Accessory/ })).toHaveTextContent("Racing wheel");
    expect(screen.getByRole("combobox", { name: /^Station/ })).toHaveTextContent("Racing wheel on Console 2");
  });

  it("a walk-in paid by UPI needs the UTR now: it is confirmed and started at once, and nothing waits in Attention Needed", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<BookingWizardScreen />);
    await user.type(screen.getByLabelText(/Find customer/), "Asha{Enter}");
    await screen.findByText(/Step 2 of 2/);
    await user.click(screen.getByRole("combobox", { name: /^Station/ }));
    await user.click(await screen.findByRole("option", { name: /^PC 3/ }));
    await pick(user, /^Game/, "Tactical Squad");
    await screen.findByRole("group", { name: "Itemized quote" }, { timeout: 4000 });
    await user.click(screen.getByRole("combobox", { name: /Payment method/ }));
    expect(screen.queryByRole("option", { name: /Razorpay/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: "UPI" }));
    await user.click(screen.getByRole("button", { name: "Book" }));
    expect(await screen.findByText(/Enter the UTR from the bank app/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^UTR/), "UTRWALK001");
    await user.click(screen.getByRole("button", { name: "Book" }));
    await waitFor(() => expect(pushed.some((u) => u.startsWith("/bookings/") && u !== "/bookings/new")).toBe(true));
    const list = await api.bookings.list("v-1", {});
    expect(list.items.some((b) => b.state === "live" && b.payment?.utr === "UTRWALK001")).toBe(true);
    const open = await api.attention.list("v-1", { state: "open", kind: "payment_confirmation" });
    expect(open.items).toHaveLength(0);
  });

  it("an advance UPI booking without a UTR shows 'Awaiting payment confirmation' and lands in Attention Needed", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<BookingWizardScreen />);
    await user.type(screen.getByLabelText(/Find customer/), "Asha{Enter}");
    await screen.findByText(/Step 2 of 2/);
    await user.click(screen.getByRole("combobox", { name: /^Station/ }));
    await user.click(await screen.findByRole("option", { name: /^PC 3/ }));
    await pick(user, /^Game/, "Tactical Squad");
    await screen.findByRole("group", { name: "Itemized quote" }, { timeout: 4000 });
    await user.click(screen.getByRole("combobox", { name: /Payment method/ }));
    expect(screen.queryByRole("option", { name: /Razorpay/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: "UPI" }));
    fireEvent.change(screen.getByLabelText(/^Start/), { target: { value: isoToZonedLocal(new Date(Date.now() + 2 * 86_400_000).toISOString(), "Asia/Kolkata") } });
    await screen.findByRole("group", { name: "Itemized quote" }, { timeout: 4000 });
    await user.click(screen.getByRole("button", { name: "Book" }));
    expect(await screen.findByText("Awaiting payment confirmation")).toBeInTheDocument();
    const open = await api.attention.list("v-1", { state: "open", kind: "payment_confirmation" });
    expect(open.items).toHaveLength(1);
  });
});

describe("confirm payment", () => {
  async function upiBooking(api: Awaited<ReturnType<typeof renderScreen>>["api"]) {
    const start = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const q = await api.quotes.create("v-1", { customerId: "c-1", stationId: "st-1", players: 2, gameId: "g-2", startAt: start, durationMinutes: 60 });
    return api.bookings.create("v-1", { quoteId: q.quoteId, paymentMethod: "upi", expectedQuoteTotal: q.total }, { idempotencyKey: "upi-1" });
  }

  it("confirms with or without a UTR; a typed UTR must be well formed", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<div />);
    const made = await upiBooking(api);
    const { api: api2 } = await renderScreen(<ConfirmPaymentDialog bookingId={made.booking.id} open onOpenChange={() => {}} />, { wrap: () => api });
    const dialog = await screen.findByRole("dialog", { name: "Confirm payment" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Confirm payment" })).toBeEnabled());
    await user.type(within(dialog).getByLabelText(/UTR number/), "ab-1");
    await user.click(within(dialog).getByRole("button", { name: "Confirm payment" }));
    expect(await within(dialog).findByText(/Enter the UTR/)).toBeInTheDocument();
    expect((await api2.bookings.get("v-1", made.booking.id)).booking.state).toBe("pending_payment");
    await user.clear(within(dialog).getByLabelText(/UTR number/));
    await user.type(within(dialog).getByLabelText(/UTR number/), "UTR123456");
    await user.click(within(dialog).getByRole("button", { name: "Confirm payment" }));
    await waitFor(async () => expect((await api2.bookings.get("v-1", made.booking.id)).booking.state).toBe("confirmed"));
    expect((await api2.bookings.get("v-1", made.booking.id)).booking.payment).toMatchObject({ confirmed: true, utr: "UTR123456" });
  });

  it("explains a duplicate UTR", async () => {
    const user = userEvent.setup();
    const confirmPayment = vi.fn().mockRejectedValue(Object.assign(new (await import("@/lib/api")).ApiError({ status: 409, code: "DUPLICATE_UTR", message: "dup" })));
    await renderScreen(<ConfirmPaymentDialog bookingId="bk-5" open onOpenChange={() => {}} />, { wrap: (api) => ({ ...api, bookings: { ...api.bookings, confirmPayment } }) });
    const dialog = await screen.findByRole("dialog", { name: "Confirm payment" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Confirm payment" })).toBeEnabled());
    await user.type(within(dialog).getByLabelText(/UTR number/), "UTR123456");
    await user.click(within(dialog).getByRole("button", { name: "Confirm payment" }));
    expect(await within(dialog).findByText("UTR already used")).toBeInTheDocument();
  });

  it("an unconfirmed booking shows in Attention Needed and the case disappears once confirmed", async () => {
    const user = userEvent.setup();
    const { api, qc } = await renderScreen(<AttentionScreen />);
    const made = await upiBooking(api);
    await qc.invalidateQueries();
    expect(await screen.findByText(/Payment to confirm: Asha Kulkarni/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm payment" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Confirm payment" })).toBeEnabled());
    await user.type(within(dialog).getByLabelText(/UTR number/), "UTR999888");
    await user.type(within(dialog).getByLabelText(/Note/), "Paid at counter");
    await user.click(within(dialog).getByRole("button", { name: "Confirm payment" }));
    await waitFor(() => expect(screen.queryByText(/Payment to confirm: Asha Kulkarni/)).not.toBeInTheDocument());
    expect((await api.bookings.get("v-1", made.booking.id)).booking.state).toBe("confirmed");
  });

  it("the bookings list filters Unconfirmed and shows the UTR once confirmed", async () => {
    const user = userEvent.setup();
    const { api, qc } = await renderScreen(<BookingsListScreen />);
    const made = await upiBooking(api);
    await qc.invalidateQueries();
    await user.click(screen.getByRole("button", { name: "Unconfirmed" }));
    expect(await screen.findByRole("button", { name: /Confirm payment for Asha Kulkarni/ })).toBeInTheDocument();
    await api.bookings.confirmPayment("v-1", made.booking.id, { utr: "UTR777666" }, { idempotencyKey: "cp", expectedVersion: made.booking.version });
    await user.click(screen.getByRole("button", { name: "Confirmed" }));
    expect(await screen.findByText("UTR UTR777666")).toBeInTheDocument();
  });
});

describe("issue #4: a finished session frees the station without a reload", () => {
  it("shows the station as available on the live floor right after the session is completed", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<LiveFloorScreen />);
    const card = await screen.findByRole("group", { name: "Console 1" });
    expect(card).toHaveTextContent("In session");
    await user.click(within(card).getByRole("button", { name: "Complete session" }));
    const dialog = await screen.findByRole("dialog", { name: "Complete session" });
    await user.click(within(dialog).getByRole("button", { name: "Complete session" }));
    await waitFor(() => expect(screen.getByRole("group", { name: "Console 1" })).toHaveTextContent("Free now"));
    const free = await api.stations.freeSearch("v-1", { startAt: new Date().toISOString(), durationMinutes: 30 });
    expect(free.stations.map((s) => s.id)).toContain("st-1");
  });
});

describe("live floor station actions", () => {
  it("offers Start session (a picker of booked sessions) and Book a session on a free station", async () => {
    const user = userEvent.setup();
    await renderScreen(<LiveFloorScreen />);
    const card = await screen.findByTestId("station-st-2");
    expect(within(card).getByRole("link", { name: /Book a session/ })).toHaveAttribute("href", "/bookings/new?station=st-2");
    await user.click(within(card).getByRole("button", { name: /Start session/ }));
    const dialog = await screen.findByRole("dialog", { name: /Start a session on/ });
    expect(dialog).toHaveTextContent(/No booked sessions|Start/);
  });
});
