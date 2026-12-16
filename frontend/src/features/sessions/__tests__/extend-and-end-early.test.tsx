import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderScreen } from "@/features/bookings/__tests__/harness";
import type { ApiClient } from "@/lib/api";
import type { EndPreview, ExtendPreview } from "@/lib/api/schemas";
import { CompleteSessionDialog } from "../CompleteSessionDialog";
import { ExtendSessionDialog } from "../ExtendSessionDialog";

vi.mock("next/navigation", async () => (await import("@/features/bookings/__tests__/nav-mock")).navigationMock);

/** Renders against the mock API after `setup` has installed spies, so the dialog's very first request already sees them. */
const mount = (ui: ReactElement, setup: (api: ApiClient) => void) => renderScreen(ui, { wrap: (api) => (setup(api), api) });

const inr = (n: number) => ({ amountMinor: String(n), currency: "INR" });
const session = { id: "ses-1", bookingId: "bk-1", version: 1, startedAt: new Date(Date.now() - 20 * 60_000).toISOString(), stationName: "Console 1", customerName: "Asha", reservedMinutes: 60 };
const endAt = new Date(Date.now() + 40 * 60_000).toISOString();
const base: ExtendPreview = {
  sessionId: "ses-1", currentEndAt: endAt, newEndAt: null, minutes: null, stepMinutes: 30, minMinutes: 30, maxMinutes: 60, allowedMinutes: [30],
  freeUntil: new Date(Date.now() + 85 * 60_000).toISOString(), price: null, available: false, conflict: null,
};
const ok30: ExtendPreview = { ...base, minutes: 30, newEndAt: new Date(Date.now() + 70 * 60_000).toISOString(), price: inr(7500), available: true };

describe("ExtendSessionDialog", () => {
  it("shows where the station is free until, previews the price of a preset and extends once", async () => {
    const user = userEvent.setup();
    let extend!: ReturnType<typeof vi.spyOn>;
    await mount(<ExtendSessionDialog session={session} open onOpenChange={() => {}} />, (api) => {
      vi.spyOn(api.sessions, "extendPreview").mockImplementation(async (_v, _id, input) => (input.minutes === 30 ? ok30 : base));
      extend = vi.spyOn(api.sessions, "extend").mockResolvedValue({ charge: { id: "c1", minutes: 30, amount: inr(7500), newEndAt: ok30.newEndAt! } } as never) as never;
    });
    const dialog = await screen.findByRole("dialog", { name: "Extend session" });
    expect(await within(dialog).findByTestId("extend-limits")).toHaveTextContent(/Station free until/);
    expect(within(dialog).getByRole("button", { name: "Extend" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "30 min" }));
    expect(await within(dialog).findByTestId("extend-price")).toHaveTextContent(/75/);
    await user.click(within(dialog).getByRole("button", { name: "Extend" }));
    await waitFor(() => expect(extend).toHaveBeenCalledTimes(1));
    expect(extend.mock.calls[0]![2]).toEqual({ minutes: 30 });
    expect(extend.mock.calls[0]![3]).toMatchObject({ expectedVersion: 1 });
  });

  it("explains a conflict and keeps Extend disabled", async () => {
    const user = userEvent.setup();
    await mount(<ExtendSessionDialog session={session} open onOpenChange={() => {}} />, (api) => {
      vi.spyOn(api.sessions, "extendPreview").mockImplementation(async (_v, _id, input) =>
        input.minutes === 60 ? { ...base, minutes: 60, conflict: { code: "STATION_CONFLICT", message: "Console 1 is booked from 5:30 pm" } } : base,
      );
    });
    const dialog = await screen.findByRole("dialog", { name: "Extend session" });
    await user.click(await within(dialog).findByRole("button", { name: "60 min" }));
    expect(await within(dialog).findByTestId("extend-conflict")).toHaveTextContent(/booked from 5:30 pm/);
    expect(within(dialog).getByRole("button", { name: "Extend" })).toBeDisabled();
  });

  it("takes a custom number of minutes", async () => {
    const user = userEvent.setup();
    let preview!: ReturnType<typeof vi.spyOn>;
    await mount(<ExtendSessionDialog session={session} open onOpenChange={() => {}} />, (api) => {
      preview = vi.spyOn(api.sessions, "extendPreview").mockResolvedValue(ok30) as never;
    });
    const dialog = await screen.findByRole("dialog", { name: "Extend session" });
    await user.type(within(dialog).getByLabelText("Custom minutes"), "30");
    await waitFor(() => expect(preview.mock.calls.some((c: unknown[]) => (c[2] as { minutes?: number }).minutes === 30)).toBe(true));
  });

  it('offers only 30-minute steps: no 15 minute preset, and a custom 15 or 45 is refused before any request', async () => {
    const user = userEvent.setup();
    let preview!: ReturnType<typeof vi.spyOn>;
    await mount(<ExtendSessionDialog session={session} open onOpenChange={() => {}} />, (api) => {
      preview = vi.spyOn(api.sessions, 'extendPreview').mockResolvedValue(base) as never;
    });
    const dialog = await screen.findByRole('dialog', { name: 'Extend session' });
    expect(within(dialog).queryByRole('button', { name: '15 min' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '30 min' })).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Custom minutes'), '15');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/at least 30 minutes, in steps of 30/);
    await user.clear(within(dialog).getByLabelText('Custom minutes'));
    await user.type(within(dialog).getByLabelText('Custom minutes'), '45');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/steps of 30/);
    expect(preview.mock.calls.some((c: unknown[]) => [15, 45].includes((c[2] as { minutes?: number }).minutes ?? 0))).toBe(false);
    expect(within(dialog).getByRole('button', { name: 'Extend' })).toBeDisabled();
  });

  it('says which membership benefits were applied to the extra time', async () => {
    const user = userEvent.setup();
    await mount(<ExtendSessionDialog session={session} open onOpenChange={() => {}} />, (api) => {
      vi.spyOn(api.sessions, 'extendPreview').mockImplementation(async (_v, _id, input) => (input.minutes === 30 ? { ...ok30, price: inr(0), benefits: { listPrice: inr(7500), membershipDiscount: inr(0), includedMinutes: 30 } } : base));
    });
    const dialog = await screen.findByRole('dialog', { name: 'Extend session' });
    await user.click(await within(dialog).findByRole('button', { name: '30 min' }));
    expect(await within(dialog).findByTestId('extend-benefits')).toHaveTextContent(/30 min included/);
  });
});

const endPreview = (unused: number): EndPreview => ({
  sessionId: "ses-1", actualEndAt: new Date().toISOString(), reservedMinutes: 60, playedMinutes: 60 - unused, unusedMinutes: unused, billed: inr(15000), paid: inr(15000),
  options: [
    { settlement: "keep_full", credit: inr(0), refund: inr(0), billedAfter: inr(15000) },
    { settlement: "credit_unused", credit: inr(9750), refund: inr(0), billedAfter: inr(5250) },
    { settlement: "refund_unused", credit: inr(9750), refund: inr(9750), billedAfter: inr(5250) },
  ],
});

describe("ending early", () => {
  it("offers the three settlements with the full amount kept by default, and sends the one chosen", async () => {
    const user = userEvent.setup();
    let complete!: ReturnType<typeof vi.spyOn>;
    await mount(<CompleteSessionDialog early session={session} open onOpenChange={() => {}} />, (api) => {
      vi.spyOn(api.sessions, "endPreview").mockResolvedValue(endPreview(39));
      complete = vi.spyOn(api.sessions, "complete").mockResolvedValue({ ledgerOutcome: "ok", settlement: { settlement: "credit_unused", unusedMinutes: 39, credit: inr(9750) } } as never) as never;
    });
    const dialog = await screen.findByRole("dialog", { name: "End session early" });
    const group = await within(dialog).findByTestId("settlement");
    expect(group).toHaveTextContent(/21 minutes played, 39 unused/);
    expect(within(group).getByRole("radio", { name: /Keep the full amount/ })).toBeChecked();
    expect(group).toHaveTextContent(/97\.50/);
    await user.click(within(group).getByRole("radio", { name: /Credit the unused time/ }));
    await user.click(within(dialog).getByRole("button", { name: "End session" }));
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    expect(complete.mock.calls[0]![2]).toMatchObject({ settlement: "credit_unused" });
  });

  it("keeps the full amount by default: no settlement is sent", async () => {
    const user = userEvent.setup();
    let complete!: ReturnType<typeof vi.spyOn>;
    await mount(<CompleteSessionDialog early session={session} open onOpenChange={() => {}} />, (api) => {
      vi.spyOn(api.sessions, "endPreview").mockResolvedValue(endPreview(39));
      complete = vi.spyOn(api.sessions, "complete").mockResolvedValue({ ledgerOutcome: "ok" } as never) as never;
    });
    const dialog = await screen.findByRole("dialog", { name: "End session early" });
    await within(dialog).findByTestId("settlement");
    await user.click(within(dialog).getByRole("button", { name: "End session" }));
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    expect(complete.mock.calls[0]![2]).not.toHaveProperty("settlement");
  });

  it("shows no settlement choice when no time is unused", async () => {
    await mount(<CompleteSessionDialog session={session} open onOpenChange={() => {}} />, (api) => {
      vi.spyOn(api.sessions, "endPreview").mockResolvedValue(endPreview(0));
    });
    await screen.findByRole("dialog", { name: "Complete session" });
    await waitFor(() => expect(screen.queryByTestId("settlement")).not.toBeInTheDocument());
  });
});
