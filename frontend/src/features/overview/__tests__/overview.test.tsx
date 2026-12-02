import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderScreen } from "@/features/bookings/__tests__/harness";
import { ApiError } from "@/lib/api";
import { OverviewScreen } from "../OverviewScreen";

vi.mock("next/navigation", async () => (await import("@/features/bookings/__tests__/nav-mock")).navigationMock);

describe("OverviewScreen", () => {
  it("derives every figure from API data", async () => {
    await renderScreen(<OverviewScreen />);
    const figures = await screen.findByRole("region", { name: "Key figures" });
    // 1 of 5 in-service stations is in session (Console 3 is offline).
    expect(await within(figures).findByText("20%")).toBeInTheDocument();
    expect(within(figures).getByText("1 of 5 stations in session")).toBeInTheDocument();
    expect(await within(figures).findByLabelText("Open attention needed")).toHaveTextContent("1");
    expect(await screen.findByText("Active memberships")).toBeInTheDocument();
  });

  it("shows an error state with retry when a source fails", async () => {
    await renderScreen(<OverviewScreen />, {
      wrap: (api) => ({ ...api, liveFloor: { get: () => Promise.reject(new ApiError({ status: 500, code: "INTERNAL", message: "x" })) } }),
    });
    expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toBeInTheDocument();
  });
});
