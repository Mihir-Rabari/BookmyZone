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
    await user.click(within(dialog).getByRole("checkbox", { name: "Console lounge" }));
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

import { StationsScreen } from "../stations/StationsScreen";

describe("price asked in the station dialog", () => {
  it("asks the hour and 30 minute price for a new station and saves them as its any-party-size price", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<StationsScreen />);
    await user.click(await screen.findByRole("button", { name: /New station/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Name/), "Console 9");
    await user.click(within(dialog).getByRole("combobox", { name: /Station type/ }));
    await user.click(await screen.findByRole("option", { name: "Console lounge" }));
    await user.type(within(dialog).getByLabelText(/Player capacity/), "4");
    await user.click(within(dialog).getByRole("button", { name: "Create station" }));
    expect(await within(dialog).findByText("Enter the price for one hour")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Price per hour/), "120");
    await user.type(within(dialog).getByLabelText(/30 minute price/), "70");
    await user.click(within(dialog).getByRole("button", { name: "Create station" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const id = (await real.resources.list("v-1", "stations", {})).items.find((x) => x.name === "Console 9")!.id;
    const doc = await real.config.get("v-1", "pricing");
    const lines = (doc.values.targetLines as { targetId: string; minutes: number; priceMinor: number; mode: string; players: number }[]).filter((l) => l.targetId === id);
    expect(lines.map((l) => [l.minutes, l.priceMinor, l.mode, l.players]).sort()).toEqual([[30, 7000, "base", 0], [60, 12000, "base", 0]]);
  });
});

describe("editing a station right after creating it", () => {
  it("keeps the prices saved with it (the dialog must not open on a tariff cached before that publish)", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<StationsScreen />);
    await user.click(await screen.findByRole("button", { name: /New station/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Name/), "Console 8");
    await user.click(within(dialog).getByRole("combobox", { name: /Station type/ }));
    await user.click(await screen.findByRole("option", { name: "Console lounge" }));
    await user.type(within(dialog).getByLabelText(/Player capacity/), "4");
    await user.type(within(dialog).getByLabelText(/Price per hour/), "120");
    await user.click(within(dialog).getByRole("button", { name: "Create station" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.click(await screen.findByRole("button", { name: "Edit Console 8" }));
    const edit = await screen.findByRole("dialog");
    expect(within(edit).getByLabelText(/Price per hour/)).toHaveValue("120.00");
    await user.clear(within(edit).getByLabelText(/^Name/));
    await user.type(within(edit).getByLabelText(/^Name/), "Console 8 B");
    await user.click(within(edit).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const id = (await real.resources.list("v-1", "stations", {})).items.find((x) => x.name === "Console 8 B")!.id;
    const doc = await real.config.get("v-1", "pricing");
    const lines = (doc.values.targetLines as { targetId: string; minutes: number; priceMinor: number }[]).filter((l) => l.targetId === id);
    expect(lines.map((l) => [l.minutes, l.priceMinor])).toEqual([[60, 12000]]);
  });
});
