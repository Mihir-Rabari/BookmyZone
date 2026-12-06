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
import { LoyaltyPoolsScreen } from "../loyalty/LoyaltyPoolsScreen";
import { PricingScreen } from "./PricingScreen";

describe("station price grid", () => {
  it("adds a party size and shows an hour and a 30 minute box for the chosen station", async () => {
    const user = userEvent.setup();
    renderWithMock(<PricingScreen />);
    await user.click(await screen.findByRole("combobox", { name: "Prices for" }));
    await user.click(await screen.findByRole("option", { name: "Console 1" }));
    await user.click(await screen.findByRole("combobox", { name: "Add a party size" }));
    await user.click(await screen.findByRole("option", { name: "2 players" }));
    const hour = await screen.findByLabelText("Console 1 2 players hour price");
    const half = screen.getByLabelText("Console 1 2 players 30 minute price");
    expect(half).toHaveAttribute("placeholder", "Not bookable");
    await user.type(hour, "300");
    expect(hour).toHaveValue("300");
    await user.type(half, "180");
    await user.clear(half);
    expect(half).toHaveValue("");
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

describe("loyalty pools and games", () => {
  it("creates a pool with exclusions chosen from lists", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<LoyaltyPoolsScreen />);
    await user.click(await screen.findByRole("button", { name: "New loyalty pool" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Name/), "Console hours");
    await user.type(within(dialog).getByLabelText(/Paid hours needed/), "10");
    await user.type(within(dialog).getByLabelText(/Reward hours/), "1");
    await user.type(within(dialog).getByLabelText(/Rewards per month/), "2");
    await user.click(within(dialog).getByRole("checkbox", { name: "Racing wheel" }));
    await user.click(within(dialog).getByRole("button", { name: /Create|Save/ }));
    await waitFor(async () => expect((await real.resources.list("v-1", "loyalty-pools", {})).items).toHaveLength(1));
    const [p] = (await real.resources.list("v-1", "loyalty-pools", {})).items;
    expect(p).toMatchObject({ thresholdHours: 10, rewardHours: 1, repeatsPerMonth: 2 });
    expect(p.excludedAccessoryIds).toEqual(["acc-2"]);
  });

  it("offers a pricing mode and a loyalty pool dropdown on games", async () => {
    const user = userEvent.setup();
    renderWithMock(<GamesScreen />);
    await user.click(await screen.findByRole("button", { name: "New game" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: /Pricing mode/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: /Loyalty pool/ })).toBeInTheDocument();
  });
});
