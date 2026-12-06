import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithMock, sessionMock } from "../resource-kit/test-harness";

vi.mock("@/lib/auth/session", () => sessionMock());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/accessories", useSearchParams: () => new URLSearchParams() }));

import { AccessoriesScreen } from "../accessories/AccessoriesScreen";

describe("price asked in the accessory dialog", () => {
  it("asks the hour and 30 minute price for an add-on, and saves them into the pricing tariff", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<AccessoriesScreen />);
    await user.click(await screen.findByRole("button", { name: /New accessory/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Name/), "Haptic vest");
    await user.type(within(dialog).getByLabelText(/Total stock/), "2");
    await user.click(within(dialog).getByRole("button", { name: "Create accessory" }));
    expect(await within(dialog).findByText("Enter the price for one hour")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Price per hour/), "50");
    await user.type(within(dialog).getByLabelText(/30 minute price/), "30");
    await user.click(within(dialog).getByRole("button", { name: "Create accessory" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const { items } = await real.resources.list("v-1", "accessories", {});
    const id = items.find((a) => a.name === "Haptic vest")!.id;
    const doc = await real.config.get("v-1", "pricing");
    const lines = (doc.values.targetLines as { targetId: string; minutes: number; priceMinor: number; mode: string }[]).filter((l) => l.targetId === id);
    expect(lines.map((l) => [l.minutes, l.priceMinor, l.mode]).sort()).toEqual([[30, 3000, "addon"], [60, 5000, "addon"]]);
  });
});
