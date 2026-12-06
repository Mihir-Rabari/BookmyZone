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

import { LoyaltyPoolsScreen } from "./LoyaltyPoolsScreen";

async function fillPool(user: ReturnType<typeof userEvent.setup>, name: string) {
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText(/^Name/), name);
  await user.type(within(dialog).getByLabelText(/Paid hours needed/), "10");
  await user.type(within(dialog).getByLabelText(/Reward hours/), "1");
  return dialog;
}

describe("loyalty pool games", () => {
  it("assigns the picked games to the new pool and shows them in the list", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<LoyaltyPoolsScreen />);
    await user.click(await screen.findByRole("button", { name: /New loyalty pool/ }));
    const dialog = await fillPool(user, "Football loyalty");
    await user.click(await within(dialog).findByRole("checkbox", { name: "Football Arena" }));
    await user.click(within(dialog).getByRole("button", { name: /Create loyalty pool/ }));

    await waitFor(async () => {
      const { items: pools } = await real.resources.list("v-1", "loyalty-pools", {});
      expect(pools).toHaveLength(1);
      const { items: games } = await real.resources.list("v-1", "games", {});
      expect(games.find((g) => g.name === "Football Arena")?.loyaltyPoolId).toBe(pools[0].id);
      expect(games.find((g) => g.name === "Kart Racers")?.loyaltyPoolId ?? null).toBeNull();
    });
    expect(await screen.findByText("Football Arena")).toBeInTheDocument();
  });

  it("does not send the game picker as part of the pool payload", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<LoyaltyPoolsScreen />);
    const create = vi.spyOn(real.resources, "create");
    await user.click(await screen.findByRole("button", { name: /New loyalty pool/ }));
    const dialog = await fillPool(user, "Kart loyalty");
    await user.click(await within(dialog).findByRole("checkbox", { name: "Kart Racers" }));
    await user.click(within(dialog).getByRole("button", { name: /Create loyalty pool/ }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][2]).not.toHaveProperty("gameIds");
  });
});
