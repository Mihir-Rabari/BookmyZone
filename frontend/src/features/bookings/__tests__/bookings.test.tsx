import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { BookingDetailScreen } from "../BookingDetailScreen";
import { BookingsListScreen } from "../BookingsListScreen";
import { HoldCountdown } from "../HoldCountdown";
import { renderScreen } from "./harness";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock);

describe("BookingsListScreen", () => {
  it("shows a loading state, then real bookings from the API", async () => {
    await renderScreen(<BookingsListScreen />);
    expect(screen.getByRole("status")).toHaveTextContent(/loading bookings/i);
    expect((await screen.findAllByRole("link", { name: "Asha Kulkarni" })).length).toBeGreaterThan(0);
    expect(screen.getByRole("table", { name: "Bookings" })).toBeInTheDocument();
  });

  it("applies URL filters and shows an empty state with guidance", async () => {
    await renderScreen(<BookingsListScreen />, { search: "state=expired" });
    expect(await screen.findByText("No bookings match these filters")).toBeInTheDocument();
  });

  it("shows an error state and retries", async () => {
    let fail = true;
    await renderScreen(<BookingsListScreen />, {
      wrap: (api) => ({
        ...api,
        bookings: {
          ...api.bookings,
          list: (...a) => (fail ? Promise.reject(new ApiError({ status: 503, code: "DEPENDENCY_UNAVAILABLE", message: "down" })) : api.bookings.list(...a)),
        },
      }),
    });
    expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent(/unavailable/i);
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect((await screen.findAllByRole("link", { name: "Asha Kulkarni" })).length).toBeGreaterThan(0);
  });
});

describe("BookingDetailScreen", () => {
  it("shows an error for an unknown booking", async () => {
    await renderScreen(<BookingDetailScreen id="missing" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/not found/i);
  });

  it("runs the full-duration shift flow with explicit confirmation and shows the shift UID", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<BookingDetailScreen id="bk-2" />);
    expect(await screen.findByText("Available (0 of 1 used)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Shift" }));
    const dialog = await screen.findByRole("dialog", { name: "Shift booking" });
    expect(within(dialog).getByRole("button", { name: "Review shift" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Find available slots" }));
    const radios = await within(dialog).findAllByRole("radio");
    expect(radios.length).toBeGreaterThan(0);
    await user.click(radios[radios.length - 1]);
    await user.click(within(dialog).getByRole("button", { name: "Review shift" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Confirm shift" });
    expect(confirm).toHaveTextContent(/full 60 minutes/);
    expect(confirm).toHaveTextContent(/one shift allowance/);
    const confirmButton = within(confirm).getByRole("button", { name: "Shift booking" });
    expect(confirmButton).toBeEnabled(); // the reason is optional
    await user.type(within(confirm).getByLabelText(/Reason/), "Customer asked for later");
    await user.click(confirmButton);
    await waitFor(() => expect(screen.getByText("Used (1 of 1)")).toBeInTheDocument());
    const detail = await api.bookings.get("v-1", "bk-2");
    expect(detail.shifts).toHaveLength(1);
    expect(screen.getAllByText(new RegExp(detail.shifts[0].shiftUid)).length).toBeGreaterThan(0);
    // The one-shift allowance is spent: the dialog explains it.
    await user.click(screen.getByRole("button", { name: "Shift" }));
    expect(await screen.findByText(/already used/i)).toBeInTheDocument();
  });

  it("explains a 409 conflict and offers to refresh", async () => {
    const user = userEvent.setup();
    const shift = vi.fn().mockRejectedValue(new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "stale" }));
    await renderScreen(<BookingDetailScreen id="bk-2" />, { wrap: (api): ApiClient => ({ ...api, bookings: { ...api.bookings, shift } }) });
    await screen.findByText("Available (0 of 1 used)");
    await user.click(screen.getByRole("button", { name: "Shift" }));
    const dialog = await screen.findByRole("dialog", { name: "Shift booking" });
    await user.click(within(dialog).getByRole("button", { name: "Find available slots" }));
    await user.click((await within(dialog).findAllByRole("radio"))[0]);
    await user.click(within(dialog).getByRole("button", { name: "Review shift" }));
    const confirm = await screen.findByRole("alertdialog");
    await user.type(within(confirm).getByLabelText(/Reason/), "Because");
    await user.click(within(confirm).getByRole("button", { name: "Shift booking" }));
    const alert = await within(await screen.findByRole("dialog", { name: "Shift booking" })).findByRole("alert");
    expect(alert).toHaveTextContent("Changed by someone else");
    expect(within(alert).getByRole("button", { name: "Refresh latest data" })).toBeInTheDocument();
    expect(shift).toHaveBeenCalledTimes(1);
    expect(shift.mock.calls[0][3]).toMatchObject({ expectedVersion: expect.any(Number), idempotencyKey: expect.any(String) });
  });

  it("explains a 422 refusal from the server on check-in (zero grace)", async () => {
    const user = userEvent.setup();
    const checkIn = vi.fn().mockRejectedValue(new ApiError({ status: 422, code: "SHOWUP_EXPIRED", message: "grace passed" }));
    await renderScreen(<BookingDetailScreen id="bk-2" />, { wrap: (api): ApiClient => ({ ...api, bookings: { ...api.bookings, checkIn } }) });
    await screen.findByText("Available (0 of 1 used)");
    await user.click(screen.getByRole("button", { name: "Check in" }));
    const dialog = await screen.findByRole("dialog", { name: "Check in" });
    await user.click(within(dialog).getByRole("button", { name: "Check in" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/Show-up window ended/);
  });

  it("tells staff an early start moves the booking, and shows the server message when the station is busy", async () => {
    const user = userEvent.setup();
    const checkIn = vi.fn().mockRejectedValue(new ApiError({ status: 409, code: "STATION_CONFLICT", message: "The previous session on this station has not ended yet (it frees up at 18:10), so this booking cannot start early" }));
    await renderScreen(<BookingDetailScreen id="bk-2" />, { wrap: (api): ApiClient => ({ ...api, bookings: { ...api.bookings, checkIn } }) });
    await user.click(await screen.findByRole("button", { name: "Check in" }));
    const dialog = await screen.findByRole("dialog", { name: "Check in" });
    const note = within(dialog).getByRole("note");
    expect(note).toHaveTextContent(/This booking starts at .*Starting now moves it to .* to .* \(60 min\)\. Needs the station free until then\./);
    await user.click(within(dialog).getByRole("button", { name: "Check in" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/cannot start early/);
  });

  it("tells staff a late start runs the full purchased minutes from now", async () => {
    const user = userEvent.setup();
    await renderScreen(<BookingDetailScreen id="bk-2" />, {
      wrap: (api): ApiClient => ({
        ...api,
        bookings: {
          ...api.bookings,
          get: async (...a: Parameters<ApiClient["bookings"]["get"]>) => {
            const d = await api.bookings.get(...a);
            return { ...d, booking: { ...d.booking, currentStartAt: new Date(Date.now() - 5 * 60_000).toISOString(), currentEndAt: new Date(Date.now() + 55 * 60_000).toISOString() } };
          },
        },
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Check in" }));
    const dialog = await screen.findByRole("dialog", { name: "Check in" });
    expect(within(dialog).getByRole("note")).toHaveTextContent(/Starting now runs the full 60 min: .* to /);
    expect(within(dialog).queryByText(/Starting now moves it/)).not.toBeInTheDocument();
  });

  it("reports the minutes lost when the next booking cuts a late start short", async () => {
    const user = userEvent.setup();
    await renderScreen(<BookingDetailScreen id="bk-2" />, {
      wrap: (api): ApiClient => ({
        ...api,
        bookings: {
          ...api.bookings,
          checkIn: async () => {
            const d = await api.bookings.get("v-1", "bk-2");
            return { booking: { ...d.booking, state: "live" as const, currentEndAt: "2026-03-01T19:00:00.000Z" }, lostMinutes: 5 };
          },
        },
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Check in" }));
    const dialog = await screen.findByRole("dialog", { name: "Check in" });
    await user.click(within(dialog).getByRole("button", { name: "Check in" }));
    expect(await screen.findByText(/Next booking starts at .*, so this session ends at .* \(5 min short\)/)).toBeInTheDocument();
  });

  it("corrects a missed check-in without a reason", async () => {
    const user = userEvent.setup();
    await renderScreen(<BookingDetailScreen id="bk-4" />);
    await user.click(await screen.findByRole("button", { name: "Correct arrival" }));
    const dialog = await screen.findByRole("dialog", { name: "Correct actual arrival" });
    expect(within(dialog).getByLabelText("Reason (optional)")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Correct arrival" }));
    expect(within(dialog).queryByText(/at least 3 characters/i)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Correct actual arrival" })).not.toBeInTheDocument());
  });

  it("previews the refund before cancelling and blocks cancelling without a preview", async () => {
    const user = userEvent.setup();
    await renderScreen(<BookingDetailScreen id="bk-2" />);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel booking" });
    expect(within(dialog).getByRole("button", { name: "Cancel booking" })).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Reason/), "Customer called");
    await user.click(within(dialog).getByRole("button", { name: "Preview refund" }));
    expect(await within(dialog).findByLabelText("Cancellation preview")).toHaveTextContent(/Refund/);
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Cancel booking" })).not.toBeInTheDocument());
    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
  });
});

describe("HoldCountdown", () => {
  it("counts down from the server expiry and reports expiry without confirming anything", () => {
    vi.useFakeTimers();
    try {
      let now = new Date("2030-01-01T10:00:00Z").getTime();
      const onExpired = vi.fn();
      const { unmount } = render(<HoldCountdown expiresAt="2030-01-01T10:10:00Z" nowMs={() => now} onExpired={onExpired} />);
      expect(screen.getByTestId("hold-countdown")).toHaveTextContent("10:00");
      now += 61_000;
      act(() => vi.advanceTimersByTime(1000));
      expect(screen.getByTestId("hold-countdown")).toHaveTextContent("8:59");
      now += 9 * 60_000;
      act(() => vi.advanceTimersByTime(1000));
      expect(screen.getByTestId("hold-expired")).toHaveTextContent(/not confirmed/);
      expect(onExpired).toHaveBeenCalled();
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
