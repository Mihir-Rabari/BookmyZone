import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderScreen } from "@/features/bookings/__tests__/harness";
import type { ApiClient } from "@/lib/api";
import type { ChangeGamePreview } from "@/lib/api/schemas";
import { ChangeGameDialog } from "../ChangeGameDialog";

// jsdom lacks these; Radix Select calls them when opened.
const proto = Element.prototype as unknown as Record<string, unknown>;
proto.hasPointerCapture ??= () => false;
proto.setPointerCapture ??= () => undefined;
proto.releasePointerCapture ??= () => undefined;
proto.scrollIntoView ??= () => undefined;

vi.mock("next/navigation", async () => (await import("@/features/bookings/__tests__/nav-mock")).navigationMock);

/** Renders against the mock API after `setup` has installed spies, so the dialog's very first request already sees them. */
const mount = (ui: ReactElement, setup: (api: ApiClient) => void) => renderScreen(ui, { wrap: (api) => (setup(api), api) });

const inr = (n: number) => ({ amountMinor: String(n), currency: "INR" });
const session = { id: "ses-1", version: 3, stationName: "Console 1", customerName: "Asha" };
const booking = { stationId: "st-1", gameId: "g-1", gameName: "Football Arena", gameChoice: null } as const;
const preview = (over: Partial<ChangeGamePreview>): ChangeGamePreview => ({
  sessionId: "ses-1", bookingId: "bk-1", from: { kind: "game", id: "g-1", name: "Football Arena" }, to: { kind: "game", id: "g-2", name: "Kart Racers" },
  remainingMinutes: 30, pricedMinutes: 30, fromPrice: inr(0), toPrice: inr(1500), difference: inr(1500), documentKind: "supplementary_invoice", ...over,
});

describe("ChangeGameDialog", () => {
  it("previews the rate difference of the remaining time and changes the game once, with the session version", async () => {
    const user = userEvent.setup();
    let change!: ReturnType<typeof vi.spyOn>;
    await mount(<ChangeGameDialog session={session} booking={booking} open onOpenChange={() => {}} />, (api) => {
      vi.spyOn(api.sessions, "changeGamePreview").mockResolvedValue(preview({}));
      change = vi.spyOn(api.sessions, "changeGame").mockResolvedValue({ charge: { id: "c1", minutes: 30, amount: inr(1500) }, change: { from: null, to: { kind: "game", id: "g-2", name: "Kart Racers" } } } as never) as never;
    });
    const dialog = await screen.findByRole("dialog", { name: "Change game" });
    expect(within(dialog).getByRole("button", { name: "Change game" })).toBeDisabled();
    await user.click(within(dialog).getByRole("combobox"));
    expect(screen.queryByRole("option", { name: "Football Arena" })).not.toBeInTheDocument(); // the current game is not offered
    await user.click(await screen.findByRole("option", { name: "Kart Racers" }));
    const price = await within(dialog).findByTestId("change-game-price");
    expect(price).toHaveTextContent(/will be added to the bill/);
    await user.click(within(dialog).getByRole("button", { name: "Change game" }));
    await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
    expect(change.mock.calls[0]![2]).toMatchObject({ gameId: "g-2" });
    expect(change.mock.calls[0]![3]).toMatchObject({ expectedVersion: 3 });
  });

  it("says a cheaper game is credited, and a same-rate game changes nothing on the bill", async () => {
    const user = userEvent.setup();
    await mount(<ChangeGameDialog session={session} booking={booking} open onOpenChange={() => {}} />, (a) => {
      vi.spyOn(a.sessions, "changeGamePreview").mockImplementation(async (_v, _id, input) =>
        input.gameChoice === "other" ? preview({ to: { kind: "other", id: null, name: "Other" }, toPrice: inr(0), difference: inr(0), documentKind: null }) : preview({ toPrice: inr(0), fromPrice: inr(1000), difference: inr(-1000), documentKind: "credit_note" }),
      );
    });
    const dialog = await screen.findByRole("dialog", { name: "Change game" });
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Kart Racers" }));
    expect(await within(dialog).findByTestId("change-game-price")).toHaveTextContent(/will be credited/);
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Other / switch during session" }));
    await waitFor(() => expect(within(dialog).getByTestId("change-game-price")).toHaveTextContent(/no change to the bill/));
    expect(within(dialog).getByLabelText("Game name")).toBeInTheDocument();
  });
});
