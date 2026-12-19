import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderScreen } from "@/features/bookings/__tests__/harness";
import { ApiError } from "@/lib/api";
import { AttentionScreen } from "../AttentionScreen";
import { DismissButton } from "../DismissButton";
import { ResolveDialog } from "../ResolveDialog";

vi.mock("next/navigation", async () => (await import("@/features/bookings/__tests__/nav-mock")).navigationMock);

const CASE = {
  id: "att-1", version: 1, kind: "missed_check_in" as const, state: "open" as const, bookingId: "bk-4", customerName: "Imran Shaikh", stationName: "PC 2",
  openedAt: "2030-01-01T10:00:00.000Z", allocationReleased: true, shiftAllowanceRemaining: 1, summary: "x",
};

describe("AttentionScreen", () => {
  it("shows open cases with released allocation and the shift allowance", async () => {
    await renderScreen(<AttentionScreen />);
    expect(await screen.findByText(/Missed check-in: Imran Shaikh/)).toBeInTheDocument();
    expect(screen.getByText("Allocation released")).toBeInTheDocument();
    expect(screen.getByText(/Shift allowance remaining: 1 of 1/)).toBeInTheDocument();
  });

  it("shows an empty state when nothing is open", async () => {
    await renderScreen(<AttentionScreen />, { search: "kind=dues" });
    expect(await screen.findByText("No cases match these filters")).toBeInTheDocument();
  });

  it("shows an error state", async () => {
    await renderScreen(<AttentionScreen />, {
      wrap: (api) => ({ ...api, attention: { ...api.attention, list: () => Promise.reject(new ApiError({ status: 503, code: "DEPENDENCY_UNAVAILABLE", message: "x" })) } }),
    });
    expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toBeInTheDocument();
  });
});

describe("ResolveDialog", () => {
  it("resolves without a reason (a reason is never mandatory)", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn().mockResolvedValue({});
    await renderScreen(<ResolveDialog item={CASE} open onOpenChange={() => {}} initialAction="no_show" />, {
      wrap: (api) => ({ ...api, attention: { ...api.attention, resolve } }),
    });
    const dialog = await screen.findByRole("dialog", { name: "Resolve attention case" });
    await user.click(within(dialog).getByRole("button", { name: "Resolve case" }));
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
    expect(resolve.mock.calls[0][2].reason).toBeUndefined();
    expect(within(dialog).queryByText(/at least 3 characters/i)).not.toBeInTheDocument();
  });

  it("resolves the case, marks the booking no-show and refreshes the list", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<ResolveDialog item={CASE} open onOpenChange={() => {}} initialAction="no_show" />);
    const dialog = await screen.findByRole("dialog", { name: "Resolve attention case" });
    await user.type(within(dialog).getByLabelText(/Reason/), "Customer never came");
    await user.click(within(dialog).getByRole("button", { name: "Resolve case" }));
    await waitFor(async () => expect((await api.attention.list("v-1", { state: "open" })).items).toHaveLength(0));
    expect((await api.bookings.get("v-1", "bk-4")).booking.state).toBe("no_show");
  });

  it("explains a conflict from the server instead of closing", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn().mockRejectedValue(new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "stale" }));
    await renderScreen(<ResolveDialog item={CASE} open onOpenChange={() => {}} initialAction="wait" />, {
      wrap: (api) => ({ ...api, attention: { ...api.attention, resolve } }),
    });
    const dialog = await screen.findByRole("dialog", { name: "Resolve attention case" });
    await user.type(within(dialog).getByLabelText(/Reason/), "Waiting ten minutes");
    await user.click(within(dialog).getByRole("button", { name: "Resolve case" }));
    expect(await within(dialog).findByText("Changed by someone else")).toBeInTheDocument();
    expect(resolve.mock.calls[0][3]).toMatchObject({ expectedVersion: 1 });
  });
});

describe("DismissButton", () => {
  it("dismisses an overrun alert with one tap", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn().mockResolvedValue({ case: { ...CASE, kind: "overrun", state: "resolved" }, booking: null });
    await renderScreen(<DismissButton item={{ ...CASE, kind: "overrun" }} />, {
      wrap: (api) => ({ ...api, attention: { ...api.attention, resolve } }),
    });
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
    expect(resolve.mock.calls[0][1]).toBe("att-1");
    expect(resolve.mock.calls[0][2]).toEqual({ action: "dismiss" });
    expect(resolve.mock.calls[0][3]).toMatchObject({ expectedVersion: 1 });
  });
});
