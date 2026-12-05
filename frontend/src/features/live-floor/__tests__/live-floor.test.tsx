import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderScreen } from "@/features/bookings/__tests__/harness";
import { ApiError } from "@/lib/api";
import { LiveFloorScreen, timerText } from "../LiveFloorScreen";

vi.mock("next/navigation", async () => (await import("@/features/bookings/__tests__/nav-mock")).navigationMock);

describe("timerText", () => {
  const now = new Date("2030-01-01T10:00:00Z").getTime();
  it("counts down reserved time from the server clock", () => {
    expect(timerText("2030-01-01T10:30:05Z", now)).toEqual({ text: "30:05 left of reserved time", overrun: false });
  });
  it("reports overrun without any charge", () => {
    const t = timerText("2029-12-31T23:55:00Z", now)!;
    expect(t.overrun).toBe(true);
    expect(t.text).toMatch(/No overtime is charged/);
  });
  it("returns null without a session", () => expect(timerText(null, now)).toBeNull());
});

describe("LiveFloorScreen", () => {
  it("renders every station with status, live and attention indicators separate", async () => {
    await renderScreen(<LiveFloorScreen />);
    const c1 = await screen.findByRole("group", { name: "Console 1" });
    expect(within(c1).getByText("In session")).toBeInTheDocument();
    expect(within(c1).getByText(/left of reserved time/)).toBeInTheDocument();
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
