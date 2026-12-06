import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithMock, sessionMock } from "../resource-kit/test-harness";

vi.mock("@/lib/auth/session", () => sessionMock());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/pricing",
  useSearchParams: () => new URLSearchParams(),
}));

import { BundlesScreen } from "../bundles/BundlesScreen";
import { GamesScreen } from "../games/GamesScreen";
import { PricingScreen } from "./PricingScreen";

describe("station price grid", () => {
  it("limits the rows to the players the chosen station seats and keeps 1 player as the normal price", async () => {
    const user = userEvent.setup();
    renderWithMock(<PricingScreen />);
    await user.click(await screen.findByRole("combobox", { name: "Prices for" }));
    await user.click(await screen.findByRole("option", { name: "Console 1" }));
    expect(screen.queryByRole("combobox", { name: "Add a party size" })).not.toBeInTheDocument();
    expect(screen.queryByText("Any players")).not.toBeInTheDocument();
    expect(await screen.findByLabelText("Console 1 1 player hour price")).toBeInTheDocument();
    expect(screen.getByLabelText("Console 1 4 players hour price")).toBeInTheDocument();
    expect(screen.queryByLabelText("Console 1 5 players hour price")).not.toBeInTheDocument();
    const hour = screen.getByLabelText("Console 1 2 players hour price");
    const half = screen.getByLabelText("Console 1 2 players 30 minute price");
    expect(half).toHaveAttribute("placeholder", "Same as 1 player");
    await user.type(hour, "300");
    expect(hour).toHaveValue("300");
    await user.type(half, "180");
    await user.clear(half);
    expect(half).toHaveValue("");
  });

  it("asks only for 1 player on a station that seats one", async () => {
    const user = userEvent.setup();
    renderWithMock(<PricingScreen />);
    await user.click(await screen.findByRole("combobox", { name: "Prices for" }));
    await user.click(await screen.findByRole("option", { name: "PC 1" }));
    expect(await screen.findByLabelText("PC 1 1 player hour price")).toBeInTheDocument();
    expect(screen.queryByLabelText("PC 1 2 players hour price")).not.toBeInTheDocument();
  });

  it("shows add-on and own prices for accessories", async () => {
    renderWithMock(<PricingScreen />);
    expect(await screen.findByLabelText("Extra controller hour price")).toBeInTheDocument();
    expect(screen.getByLabelText("Racing wheel 30 minute price")).toBeInTheDocument();
  });
});

describe("bundles", () => {
  it("creates a bundle from a station multi-select and needs two stations", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<BundlesScreen />);
    await user.click(await screen.findByRole("button", { name: "New bundle" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Name/), "Duo");
    await user.type(within(dialog).getByLabelText(/Players/), "4");
    await user.type(within(dialog).getByLabelText(/Price per hour/), "500");
    await user.click(within(dialog).getByRole("checkbox", { name: "Console 1" }));
    await user.click(within(dialog).getByRole("button", { name: /Create|Save/ }));
    expect(await within(dialog).findByText("Pick at least two stations")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("checkbox", { name: "Console 2" }));
    await user.click(within(dialog).getByRole("button", { name: /Create|Save/ }));
    await waitFor(async () => expect((await real.resources.list("v-1", "bundles", {})).items).toHaveLength(1));
    const [b] = (await real.resources.list("v-1", "bundles", {})).items;
    expect(b).toMatchObject({ name: "Duo", playerCount: 4, ratePerHourMinor: 50000, halfHourPriceMinor: null });
    expect(b.stationIds).toHaveLength(2);
  });
});

describe("games", () => {
  it("offers a pricing mode on games and no loyalty pool (that now belongs to the loyalty)", async () => {
    const user = userEvent.setup();
    renderWithMock(<GamesScreen />);
    await user.click(await screen.findByRole("button", { name: "New game" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: /Pricing mode/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole("combobox", { name: /Loyalty pool/ })).not.toBeInTheDocument();
  });
});
