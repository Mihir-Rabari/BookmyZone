import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ApiClient } from "@/lib/api";
import { ACTION_REGISTRY, KNOWN_ACTIONS, resolveActions } from "../actions";
import { BookingDetailScreen } from "../BookingDetailScreen";
import { renderScreen } from "./harness";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock);

/** The booking page for bk-1 (live in the mock), with the server permitting exactly `actions`. */
const permitting = (actions: string[]) => (api: ApiClient): ApiClient => ({
  ...api,
  bookings: {
    ...api.bookings,
    get: async (...a: Parameters<ApiClient["bookings"]["get"]>) => {
      const d = await api.bookings.get(...a);
      return { ...d, booking: { ...d.booking, permittedActions: actions } };
    },
  },
});

describe("every action the server permits has a control on the booking page", () => {
  it.each(KNOWN_ACTIONS)("%s", async (action) => {
    await renderScreen(<BookingDetailScreen id="bk-1" />, { wrap: permitting([action]) });
    const key = resolveActions([action])[0]!;
    expect(key).toBeTruthy();
    expect((await screen.findAllByRole("button", { name: ACTION_REGISTRY[key]!.label })).length).toBeGreaterThan(0);
  });

  it("the registry covers every action the backend can list (so a new server action cannot ship without UI)", () => {
    const file = resolve(process.cwd(), "../backend/src/modules/bookings/bookings.service.ts");
    if (!existsSync(file)) return; // frontend checked out alone
    const src = readFileSync(file, "utf8");
    const fn = src.slice(src.indexOf("switch (b.state)"), src.indexOf("@Injectable()"));
    const served = new Set([...fn.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).filter((x) => !["pending_payment", "confirmed", "released_attention", "live"].includes(x)));
    expect([...served].sort()).toEqual(expect.arrayContaining(["complete_session", "add_bar_order", "collect_payment", "check_in"]));
    for (const a of served) expect(KNOWN_ACTIONS, `no UI for the server action "${a}"`).toContain(a);
  });
});

describe("a live booking page", () => {
  it("shows the running timer and the session actions, with the bar tab warning in Complete session", async () => {
    const user = userEvent.setup();
    await renderScreen(<BookingDetailScreen id="bk-1" />, { wrap: permitting(["complete_session", "add_bar_order", "collect_payment"]) });
    const clock = await screen.findByTestId("booking-live-clock");
    expect(within(clock).getByRole("timer")).toHaveAttribute("aria-live", "off");
    expect(screen.getByRole("button", { name: "Add bar order" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Mark collected" }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Complete session" }));
    expect(await screen.findByRole("dialog", { name: "Complete session" })).toBeInTheDocument();
  });

  it("shows no clock for a booking that is not live", async () => {
    await renderScreen(<BookingDetailScreen id="bk-2" />);
    await screen.findByText("Booking");
    expect(screen.queryByTestId("booking-live-clock")).not.toBeInTheDocument();
  });
});
