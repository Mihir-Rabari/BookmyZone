import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithMock, sessionMock } from "../resource-kit/test-harness";

vi.mock("@/lib/auth/session", () => sessionMock());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/loyalty",
  useSearchParams: () => new URLSearchParams(),
}));

import { LoyaltyScreen } from "./LoyaltyScreen";

type User = ReturnType<typeof userEvent.setup>;
const CONSOLE = "stype-1";
const refresh = (qc: { invalidateQueries: () => Promise<void> }) => act(() => qc.invalidateQueries());

/** Fills the rule step and moves on. */
async function ruleStep(user: User, name: string) {
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText(/^Name/), name);
  await user.clear(within(dialog).getByLabelText(/Paid hours needed/));
  await user.type(within(dialog).getByLabelText(/Paid hours needed/), "10");
  await user.click(within(dialog).getByRole("button", { name: "Next" }));
  return dialog;
}

async function pick(user: User, dialog: HTMLElement, group: string, option: string) {
  await user.click(within(within(dialog).getByRole("radiogroup", { name: group })).getByRole("radio", { name: option }));
}

describe("loyalty page", () => {
  it("creates single-player and multiplayer loyalties for one station type, as separate rules", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<LoyaltyScreen />);
    for (const [name, players] of [["Console single", "Single player"], ["Console multi", "Multiplayer"]] as const) {
      await user.click(await screen.findByRole("button", { name: /New loyalty/ }));
      const dialog = await ruleStep(user, name);
      await pick(user, dialog, "Station types rule", "Only these");
      await user.click(within(dialog).getByRole("checkbox", { name: "Console lounge" }));
      await pick(user, dialog, "Players rule", players);
      await user.click(within(dialog).getByRole("button", { name: "Next" }));
      expect(await within(dialog).findByTestId("no-overlap")).toBeInTheDocument(); // the two never meet
      await user.click(within(dialog).getByRole("button", { name: "Create loyalty" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    }
    const { items } = await real.resources.list("v-1", "loyalty-pools", {});
    expect(items.find((p) => p.name === "Console single")).toMatchObject({ includedStationTypeIds: [CONSOLE], minPlayers: 1, maxPlayers: 1, thresholdHours: 10, active: true });
    expect(items.find((p) => p.name === "Console multi")).toMatchObject({ includedStationTypeIds: [CONSOLE], minPlayers: 2, maxPlayers: null });
    expect(await screen.findByText("Console single")).toBeInTheDocument();
    expect(screen.getByText("1 player")).toBeInTheDocument();
    expect(screen.getByText("2 or more players")).toBeInTheDocument();
    expect(screen.queryByTestId("overlap-summary")).not.toBeInTheDocument();
  });

  it("supports exclude lists: everything except the picked games", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<LoyaltyScreen />);
    await user.click(await screen.findByRole("button", { name: /New loyalty/ }));
    const dialog = await ruleStep(user, "No karts");
    await pick(user, dialog, "Games rule", "Everything except these");
    await user.click(within(dialog).getByRole("checkbox", { name: "Kart Racers" }));
    await user.click(within(dialog).getByRole("button", { name: "Next" }));
    await user.click(await within(dialog).findByRole("button", { name: "Create loyalty" }));
    await waitFor(async () => expect((await real.resources.list("v-1", "loyalty-pools", {})).items).toHaveLength(1));
    const [p] = (await real.resources.list("v-1", "loyalty-pools", {})).items;
    expect(p).toMatchObject({ includedGameIds: [], excludedGameIds: ["g-2"] });
  });

  it("warns about an overlap in the preview and says which loyalty earns; an equal priority cannot be saved", async () => {
    const user = userEvent.setup();
    const { real, qc } = renderWithMock(<LoyaltyScreen />);
    await real.resources.create("v-1", "loyalty-pools", { name: "Console any", thresholdHours: 10, rewardHours: 1, includedStationTypeIds: [CONSOLE], priority: 50 }, { idempotencyKey: "k1" });
    await refresh(qc);
    await user.click(await screen.findByRole("button", { name: /New loyalty/ }));
    const dialog = await ruleStep(user, "Console solo");
    await pick(user, dialog, "Station types rule", "Only these");
    await user.click(within(dialog).getByRole("checkbox", { name: "Console lounge" }));
    await pick(user, dialog, "Players rule", "Single player");
    await user.click(within(dialog).getByRole("button", { name: "Next" }));

    const wins = await within(dialog).findByTestId("overlap-wins");
    expect(wins).toHaveTextContent("Overlaps Console any (priority 50)");
    expect(wins).toHaveTextContent("this loyalty earns and Console any does not");

    const priority = within(dialog).getByRole("textbox", { name: /^Priority/ });
    await user.clear(priority);
    await user.type(priority, "10");
    expect(await within(dialog).findByTestId("overlap-loses")).toHaveTextContent("Console any earns and this loyalty does not");

    await user.clear(priority);
    await user.type(priority, "50");
    expect(await within(dialog).findByTestId("overlap-tie")).toHaveTextContent("same priority");
    expect(within(dialog).getByRole("button", { name: "Create loyalty" })).toBeDisabled();
  });

  it("shows overlaps between existing loyalties above the list", async () => {
    const { real, qc } = renderWithMock(<LoyaltyScreen />);
    const mk = (name: string, extra: Record<string, unknown>) => real.resources.create("v-1", "loyalty-pools", { name, thresholdHours: 10, rewardHours: 1, ...extra }, { idempotencyKey: name });
    await mk("Console any", { includedStationTypeIds: [CONSOLE], priority: 10 });
    await mk("Console solo", { includedStationTypeIds: [CONSOLE], minPlayers: 1, maxPlayers: 1, priority: 20 });
    await mk("PC", { includedStationTypeIds: ["stype-2"], priority: 20 });
    await refresh(qc);
    const summary = await screen.findByTestId("overlap-summary");
    expect(summary).toHaveTextContent("1 overlap between loyalties");
    expect(summary).toHaveTextContent("Console solo and Console any both match Console lounge, 1 player, any game");
    expect(summary).toHaveTextContent("Console solo (priority 20) earns there, Console any (10) does not");
  });

  it("shows what removing touches in the dialog, then removes it from the list", async () => {
    const user = userEvent.setup();
    const { real, qc } = renderWithMock(<LoyaltyScreen />);
    await screen.findByText("No loyalties yet");
    await real.resources.create("v-1", "loyalty-pools", { name: "Old promo", thresholdHours: 5, rewardHours: 1 }, { idempotencyKey: `k-${Math.random()}` });
    await refresh(qc);
    await user.click(await screen.findByRole("button", { name: "Remove Old promo" }));
    const dialog = await screen.findByRole("alertdialog");
    const impact = await within(dialog).findByTestId("remove-impact");
    await waitFor(() => expect(impact).toHaveTextContent("No customer has progress towards it this month."));
    expect(impact).toHaveTextContent("No customer holds free hours from it.");
    expect(impact).toHaveTextContent("No upcoming booking has its free hours reserved.");
    expect(dialog).toHaveTextContent("turn it off instead");
    await user.click(within(dialog).getByRole("button", { name: "Remove loyalty" }));
    await waitFor(async () => expect((await real.resources.list("v-1", "loyalty-pools", {})).items).toHaveLength(0));
    await waitFor(() => expect(screen.queryByText("Old promo")).not.toBeInTheDocument());
  });

  it("turns a loyalty off and on without removing it", async () => {
    const user = userEvent.setup();
    const { real, qc } = renderWithMock(<LoyaltyScreen />);
    await screen.findByText("No loyalties yet");
    await real.resources.create("v-1", "loyalty-pools", { name: "Pausable", thresholdHours: 5, rewardHours: 1 }, { idempotencyKey: `k-${Math.random()}` });
    await refresh(qc);
    await user.click(await screen.findByRole("button", { name: "Turn off Pausable" }));
    await waitFor(async () => expect((await real.resources.list("v-1", "loyalty-pools", {})).items[0]).toMatchObject({ active: false }));
    expect(await screen.findByRole("button", { name: "Turn on Pausable" })).toBeInTheDocument();
  });

  it("lists retired window programs read only, with no way to edit or create one", async () => {
    renderWithMock(<LoyaltyScreen />);
    const retired = await screen.findByTestId("retired-programs");
    expect(within(retired).getByText("Play 10 get 1")).toBeInTheDocument();
    expect(within(retired).getByText("Retired")).toBeInTheDocument();
    expect(within(retired).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/Accumulation window/i, { selector: "th" })).not.toBeInTheDocument();
  });
});
