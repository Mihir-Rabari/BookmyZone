import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderScreen } from "@/features/bookings/__tests__/harness";
import { nav } from "@/features/bookings/__tests__/nav-mock";
import { CalendarScreen } from "../CalendarScreen";
import { groupByDay } from "../CalendarGrid";
import { movedStart, placeEvents } from "../gantt/layout";
import { groupOf } from "../kanban/KanbanBoard";
import { resolveRange, startOfWeek, stepAnchor } from "../range";

vi.mock("next/navigation", async () => (await import("@/features/bookings/__tests__/nav-mock")).navigationMock);

describe("range", () => {
  it("resolves week (Monday start), month and clamps custom ranges", () => {
    expect(startOfWeek("2030-03-06")).toBe("2030-03-04");
    const w = resolveRange("week", "2030-03-06", "Asia/Kolkata");
    expect([w.fromDate, w.toDate, w.days.length]).toEqual(["2030-03-04", "2030-03-10", 7]);
    const m = resolveRange("month", "2030-02-10", "Asia/Kolkata");
    expect([m.fromDate, m.toDate, m.days.length]).toEqual(["2030-02-01", "2030-02-28", 28]);
    const c = resolveRange("custom", "2030-01-01", "Asia/Kolkata", { from: "2030-01-01", to: "2031-01-01" });
    expect(c.days).toHaveLength(62);
    expect(resolveRange("custom", "2030-01-05", "Asia/Kolkata", { from: "2030-01-05", to: "2030-01-01" }).days).toEqual(["2030-01-05"]);
  });
  it("steps by the unit of the range", () => {
    expect(stepAnchor("day", "2030-03-01", 1)).toBe("2030-03-02");
    expect(stepAnchor("week", "2030-03-01", -1)).toBe("2030-02-22");
    expect(stepAnchor("month", "2030-01-31", 1)).toBe("2030-02-01");
  });
});

describe("grouping and layout", () => {
  it("places multi-day events on each day they overlap", () => {
    const ev = { id: "e", type: "maintenance" as const, start: "2030-03-03T20:00:00Z", end: "2030-03-05T04:00:00Z", resourceId: null, status: "scheduled", entityId: "m", title: "Repair" };
    const g = groupByDay([ev], ["2030-03-04", "2030-03-05", "2030-03-06"], "Asia/Kolkata");
    expect(g.get("2030-03-04")).toHaveLength(1);
    expect(g.get("2030-03-05")).toHaveLength(1);
    expect(g.get("2030-03-06")).toHaveLength(0);
  });
  it("groups kanban bookings into Today, This week and Upcoming", () => {
    const tz = "Asia/Kolkata";
    expect(groupOf("2030-03-06T05:00:00Z", "2030-03-06", tz)).toBe("today");
    expect(groupOf("2030-03-08T05:00:00Z", "2030-03-06", tz)).toBe("week");
    expect(groupOf("2030-03-11T05:00:00Z", "2030-03-06", tz)).toBe("upcoming");
    expect(groupOf("2030-03-05T05:00:00Z", "2030-03-06", tz)).toBeNull();
  });
  it("assigns lanes to overlapping gantt bars and snaps moves to 15 minutes", () => {
    const mk = (id: string, s: string, e: string) => ({ id, type: "booking" as const, start: s, end: e, resourceId: "st", status: "confirmed", entityId: id, title: id });
    const day = new Date("2030-03-04T00:00:00Z").getTime();
    const { placed, lanes } = placeEvents([mk("a", "2030-03-04T01:00:00Z", "2030-03-04T02:00:00Z"), mk("b", "2030-03-04T01:30:00Z", "2030-03-04T02:30:00Z"), mk("c", "2030-03-04T03:00:00Z", "2030-03-04T04:00:00Z")], day, day + 86_400_000, 100);
    expect(lanes).toBe(2);
    expect(placed.map((p) => p.lane)).toEqual([0, 1, 0]);
    expect(placed[0].left).toBe(100);
    expect(movedStart("2030-03-04T01:00:00Z", 30, 120)).toBe("2030-03-04T01:15:00.000Z");
    expect(movedStart("2030-03-04T01:00:00Z", -130, 120)).toBe("2030-03-04T00:00:00.000Z");
  });
});

describe("CalendarScreen", () => {
  it("shows events from the API and hides a type when its checkbox is cleared", async () => {
    const user = userEvent.setup();
    await renderScreen(<CalendarScreen />, { search: "range=month" });
    const grid = await screen.findByRole("grid", { name: "Month calendar" }, { timeout: 5000 });
    expect(within(grid).getAllByText(/Console 3 repair/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /More filters/ }));
    await user.click(await screen.findByRole("checkbox", { name: "Maintenance" }));
    expect(nav.get()).toContain("hide=maintenance");
    expect(within(await screen.findByRole("grid", { name: "Month calendar" })).queryByText(/Console 3 repair/)).not.toBeInTheDocument();
  });

  it("opens the event detail panel from a deep link with booking actions", async () => {
    await renderScreen(<CalendarScreen />, { search: "range=week&event=ev-bk-2" });
    const panel = await screen.findByRole("dialog", {}, { timeout: 5000 });
    expect(await within(panel).findByRole("button", { name: "Shift" }, { timeout: 5000 })).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: "Open full booking" })).toHaveAttribute("href", "/bookings/bk-2");
  });

  it("shows the empty state when filters leave no events", async () => {
    await renderScreen(<CalendarScreen />, { search: "range=day&status=nothing" });
    expect(await screen.findByText("No events in this range")).toBeInTheDocument();
  });

  it("lazy loads the Kanban board with time groups and a status view", async () => {
    await renderScreen(<CalendarScreen />, { search: "view=kanban" });
    expect(await screen.findByRole("region", { name: "Today" }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "This week" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Upcoming" })).toBeInTheDocument();
  });

  it("lazy loads the Gantt timeline with a station row per station and keyboard instructions", async () => {
    await renderScreen(<CalendarScreen />, { search: "view=gantt" });
    expect(await screen.findByRole("region", { name: "Station timeline" }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getAllByRole("row").length).toBeGreaterThanOrEqual(6);
    expect(screen.getByText(/Alt with the left or right arrow/)).toBeInTheDocument();
  });
});
