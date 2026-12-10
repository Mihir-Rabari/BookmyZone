import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderScreen } from "@/features/bookings/__tests__/harness";
import { ApiError, type ApiClient } from "@/lib/api";
import type { LiveFloor } from "@/lib/api/schemas";
import { LiveFloorScreen } from "../LiveFloorScreen";

vi.mock("next/navigation", async () => (await import("@/features/bookings/__tests__/nav-mock")).navigationMock);

describe("LiveFloorScreen", () => {
  it("renders every station with status, live and attention indicators separate", async () => {
    await renderScreen(<LiveFloorScreen />);
    const c1 = await screen.findByRole("group", { name: "Console 1" });
    expect(within(c1).getByText("In session")).toBeInTheDocument();
    expect(within(c1).getByRole("timer", { name: /Console 1 session: .* left/ })).toBeInTheDocument();
    expect(within(c1).getByRole("button", { name: "Complete session" })).toBeInTheDocument();
    const pc2 = screen.getByRole("group", { name: "PC 2" });
    expect(within(pc2).getByText("Needs attention")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Console 3" })).getByText("Offline")).toBeInTheDocument();
  });

  it("filters by status from the URL and supports the list view", async () => {
    await renderScreen(<LiveFloorScreen />, { search: "status=offline&view=list" });
    const table = await screen.findByRole("table", { name: "Stations" });
    expect(within(table).getByText("Console 3")).toBeInTheDocument();
    expect(within(table).queryByText("Console 1")).not.toBeInTheDocument();
  });

  it("shows an error state when the floor cannot load", async () => {
    await renderScreen(<LiveFloorScreen />, {
      wrap: (api) => ({ ...api, liveFloor: { get: () => Promise.reject(new ApiError({ status: 500, code: "INTERNAL", message: "x" })) } }),
    });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

/** Console 1 rewritten as the scenario under test; everything else stays as the mock floor. */
const withConsole1 = (edit: (s: LiveFloor["stations"][number], at: number) => void) => (api: ApiClient): ApiClient => ({
  ...api,
  liveFloor: {
    get: async (...a: Parameters<ApiClient["liveFloor"]["get"]>) => {
      const f = await api.liveFloor.get(...a);
      const at = new Date(f.at).getTime();
      const stations = f.stations.map((s) => {
        if (s.stationName !== "Console 1") return s;
        const copy = structuredClone(s);
        edit(copy, at);
        return copy;
      });
      return { ...f, stations };
    },
  },
});
const iso = (ms: number) => new Date(ms).toISOString();

describe("live floor timers", () => {
  it("shows a large countdown, started time, end time and a progress bar for a running session", async () => {
    await renderScreen(<LiveFloorScreen />, { wrap: withConsole1((s, at) => { s.sessionEndsAt = iso(at + 42 * 60_000 + 5000); s.sessionStartedAt = iso(at - 18 * 60_000); }) });
    const c1 = await screen.findByRole("group", { name: "Console 1" });
    const timer = within(c1).getByRole("timer");
    expect(timer).toHaveTextContent(/^4[12]:\d\d$/);
    expect(timer).toHaveAttribute("aria-live", "off");
    expect(within(c1).getByTestId("session-clock")).toHaveAttribute("data-tone", "normal");
    expect(within(c1).getByText(/Started .* ends /)).toBeInTheDocument();
    expect(within(c1).getByTestId("timer-bar").dataset.percent).toBe("30");
  });

  it.each([
    [8, "amber"],
    [3, "red"],
  ])("turns the timer %i minutes before the end %s", async (min, tone) => {
    await renderScreen(<LiveFloorScreen />, { wrap: withConsole1((s, at) => { s.sessionEndsAt = iso(at + min * 60_000); s.sessionStartedAt = iso(at - 50 * 60_000); }) });
    const c1 = await screen.findByRole("group", { name: "Console 1" });
    expect(within(c1).getByTestId("session-clock")).toHaveAttribute("data-tone", tone);
  });

  it("counts up, red, once the session overruns, and says no overtime is charged", async () => {
    await renderScreen(<LiveFloorScreen />, { wrap: withConsole1((s, at) => { s.sessionEndsAt = iso(at - 192_000); s.sessionStartedAt = iso(at - 60 * 60_000); }) });
    const c1 = await screen.findByRole("group", { name: "Console 1" });
    expect(within(c1).getByRole("timer")).toHaveTextContent(/^\+03:1\d$/);
    expect(within(c1).getByTestId("session-clock")).toHaveAttribute("data-tone", "red");
    expect(within(c1).getByText(/No overtime is charged/)).toBeInTheDocument();
    expect(within(c1).getByTestId("session-ended")).toHaveTextContent("Ended, +3m over");
    expect(within(c1).getByRole("button", { name: /Complete session/ })).toBeInTheDocument();
  });

  it("shows late-by against the show-up grace for a booked customer who has not arrived", async () => {
    await renderScreen(<LiveFloorScreen />, {
      wrap: withConsole1((s, at) => {
        s.floorStatus = "booked";
        s.sessionEndsAt = null;
        s.sessionStartedAt = null;
        if (s.currentBooking) s.currentBooking = { ...s.currentBooking, state: "confirmed", currentStartAt: iso(at - 3 * 60_000), permittedActions: ["check_in", "cancel"] };
      }),
    });
    const c1 = await screen.findByRole("group", { name: "Console 1" });
    expect(within(c1).getByText("Late by")).toBeInTheDocument();
    expect(within(c1).getByRole("timer")).toHaveTextContent(/^03:0\d$/);
    expect(within(c1).getByText(/Show-up grace ends in 0[67]:/)).toBeInTheDocument();
  });

  it("shows how long an idle station is free, with an amber warning for a short gap", async () => {
    await renderScreen(<LiveFloorScreen />, {
      wrap: withConsole1((s, at) => {
        s.floorStatus = "available";
        s.sessionEndsAt = null;
        s.sessionStartedAt = null;
        const up = s.currentBooking!;
        s.currentBooking = null;
        s.upcomingBooking = { ...up, currentStartAt: iso(at + 25 * 60_000) };
      }),
    });
    const c1 = await screen.findByRole("group", { name: "Console 1" });
    expect(within(c1).getByTestId("idle-clock")).toHaveTextContent("Next booking in 25 min");
    expect(within(c1).getByTestId("idle-clock")).toHaveAttribute("data-tone", "amber");
  });

  it("summarises the floor and sorts Ending soonest", async () => {
    await renderScreen(<LiveFloorScreen />, { search: "sort=ending", wrap: withConsole1((s, at) => { s.sessionEndsAt = iso(at + 6 * 60_000); s.sessionStartedAt = iso(at - 54 * 60_000); }) });
    const summary = await screen.findByTestId("floor-summary");
    expect(within(summary).getByText("Sessions live").parentElement).toHaveTextContent("1");
    expect(within(summary).getByText("Ending in 10 min").parentElement).toHaveTextContent("1");
    expect(within(summary).getByText("Overrunning").parentElement).toHaveTextContent("0");
    const groups = screen.getAllByRole("group");
    expect(groups[0]).toHaveAccessibleName("Console 1");
  });

  it("renders the same timers in the list view", async () => {
    await renderScreen(<LiveFloorScreen />, { search: "view=list" });
    const table = await screen.findByRole("table", { name: "Stations" });
    expect(within(table).getAllByRole("timer").length).toBeGreaterThan(0);
  });

  it("runs a single shared 1 second interval however many stations there are", async () => {
    const spy = vi.spyOn(globalThis, "setInterval");
    await renderScreen(<LiveFloorScreen />, { search: "view=list" });
    await screen.findByRole("table", { name: "Stations" });
    expect(spy.mock.calls.filter((c) => c[1] === 1000)).toHaveLength(1);
    spy.mockRestore();
  });

  it("offers the shared session actions on a live station: complete and add a bar order", async () => {
    const user = userEvent.setup();
    await renderScreen(<LiveFloorScreen />);
    const c1 = await screen.findByRole("group", { name: "Console 1" });
    expect(within(c1).getByRole("button", { name: "Complete session" })).toBeInTheDocument();
    await user.click(within(c1).getByRole("button", { name: "Add bar order" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});

describe("unpaid money while a session runs", () => {
  it("shows an Unpaid badge with Mark collected on the running station, and no attention flag", async () => {
    const user = userEvent.setup();
    await renderScreen(<LiveFloorScreen />, {
      wrap: withConsole1((s) => {
        s.attention = false;
        if (s.currentBooking) s.currentBooking = { ...s.currentBooking, due: { amountMinor: "15000", currency: "INR" }, permittedActions: ["complete_session", "add_bar_order", "collect_payment"] };
      }),
    });
    const c1 = await screen.findByRole("group", { name: "Console 1" });
    expect(within(c1).getByText(/^Unpaid/)).toHaveTextContent(/150/);
    expect(within(c1).queryByText("Needs attention")).not.toBeInTheDocument();
    await user.click(within(c1).getByRole("button", { name: "Mark collected" }));
    expect(await screen.findByRole("dialog", { name: "Collect the due" })).toBeInTheDocument();
  });

  it("shows no Unpaid badge when nothing is owed", async () => {
    await renderScreen(<LiveFloorScreen />, { wrap: withConsole1((s) => { if (s.currentBooking) s.currentBooking = { ...s.currentBooking, due: null }; }) });
    const c1 = await screen.findByRole("group", { name: "Console 1" });
    expect(within(c1).queryByText(/^Unpaid/)).not.toBeInTheDocument();
  });
});
