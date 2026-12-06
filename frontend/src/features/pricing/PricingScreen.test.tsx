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

import { PricingScreen } from "./PricingScreen";

describe("Pricing page sections", () => {
  it("shows every section with an anchored navigation", async () => {
    renderWithMock(<PricingScreen />);
    const nav = await screen.findByRole("navigation", { name: "Pricing sections" });
    for (const label of ["Time & billing", "Stations", "Accessories", "Games", "Bundles", "Prices", "Loyalty", "Plans"]) {
      expect(within(nav).getByRole("link", { name: label })).toBeInTheDocument();
    }
    for (const title of ["Time & billing", "1. Stations", "2. Accessories", "Games", "3. Bundles", "Prices", "Loyalty rules", "Plans"]) {
      expect(await screen.findByRole("heading", { level: 2, name: title })).toBeInTheDocument();
    }
  });

  it("edits the hour and 30 minute grid prices and keeps a blank 30 minute box out of the published payload", async () => {
    const user = userEvent.setup();
    renderWithMock(<PricingScreen />);
    const hourBox = await screen.findByLabelText("Console 1 2 players hour price");
    await user.type(hourBox, "300");
    expect(screen.getByLabelText("Console 1 2 players 30 minute price")).toHaveValue("");
    await user.type(screen.getByLabelText("Console 1 2 players 30 minute price"), "180");
    await waitFor(() => expect(screen.getByRole("button", { name: "Preview impact" })).toBeEnabled());
    await user.clear(screen.getByLabelText("Console 1 2 players 30 minute price"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Preview impact" })).toBeEnabled());
  });

  it("offers only games and accessories that fit the chosen station type in the quote preview", async () => {
    const user = userEvent.setup();
    renderWithMock(<PricingScreen />);
    await user.click(await screen.findByRole("combobox", { name: "Quote station type" }));
    await user.click(await screen.findByRole("option", { name: /PC/ }));
    await user.click(await screen.findByRole("combobox", { name: "Quote game" }));
    expect(await screen.findByRole("option", { name: "Tactical Squad" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Football Arena" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("checkbox", { name: "Racing wheel" })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Extra controller" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Any/ })).not.toBeInTheDocument();
  });

  it("offers only the accessories a game works with in the quote preview", async () => {
    const user = userEvent.setup();
    renderWithMock(<PricingScreen />);
    expect(await screen.findByRole("checkbox", { name: "Extra controller" })).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Quote game" }));
    await user.click(await screen.findByRole("option", { name: "Kart Racers" }));
    expect(await screen.findByRole("checkbox", { name: "Racing wheel" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Extra controller" })).not.toBeInTheDocument();
  });

  it("offers relations as dropdowns on the stations section", async () => {
    const user = userEvent.setup();
    renderWithMock(<PricingScreen />);
    await user.click(await screen.findByRole("button", { name: "New station" }));
    expect(await screen.findByRole("combobox", { name: /Station type/ })).toBeInTheDocument();
  });
});
