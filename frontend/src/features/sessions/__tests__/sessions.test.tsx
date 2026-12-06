import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderScreen } from "@/features/bookings/__tests__/harness";
import { CompleteSessionDialog } from "../CompleteSessionDialog";
import { SessionsScreen } from "../SessionsScreen";

vi.mock("next/navigation", async () => (await import("@/features/bookings/__tests__/nav-mock")).navigationMock);

describe("SessionsScreen", () => {
  it("lists sessions with reserved and actual durations", async () => {
    await renderScreen(<SessionsScreen />);
    const table = await screen.findByRole("table", { name: "Sessions" });
    expect(within(table).getByText("Console 1")).toBeInTheDocument();
    expect(within(table).getByText("1 h 30 min")).toBeInTheDocument();
    expect(within(table).getByText("In progress")).toBeInTheDocument();
    expect(within(table).getByText("1 h 2 min")).toBeInTheDocument();
  });

  it("filters via the URL and shows an empty state", async () => {
    await renderScreen(<SessionsScreen />, { search: "state=live" });
    const table = await screen.findByRole("table", { name: "Sessions" });
    expect(within(table).queryByText("PC 1")).not.toBeInTheDocument();
  });

  it("completes a live session once, with no overtime charge", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(<SessionsScreen />);
    await user.click(await screen.findByRole("button", { name: "Complete" }));
    const dialog = await screen.findByRole("dialog", { name: "Complete session" });
    expect(dialog).toHaveTextContent(/not charged/);
    await user.click(within(dialog).getByRole("button", { name: "Complete session" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Complete session" })).not.toBeInTheDocument());
    expect(await screen.findByText("No overtime charge applied")).toBeInTheDocument();
    const sessions = await api.sessions.list("v-1", { state: "live" });
    expect(sessions.items).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Complete" })).not.toBeInTheDocument();
  });

  // Found against the real backend: a session checked in seconds ago started after the minute the end input
  // defaults to, so the default end was reported as "before the session start".
  it("accepts the default end when the session started within the current minute", async () => {
    const user = userEvent.setup();
    const { api } = await renderScreen(
      <CompleteSessionDialog session={{ id: "ses-1", bookingId: "bk-1", version: 1, startedAt: new Date().toISOString(), stationName: "Console 1", customerName: "Asha", reservedMinutes: 60 }} open onOpenChange={() => {}} />,
    );
    const complete = vi.spyOn(api.sessions, "complete").mockResolvedValue({ ledgerOutcome: "ok" } as never);
    const dialog = await screen.findByRole("dialog", { name: "Complete session" });
    await user.click(within(dialog).getByRole("button", { name: "Complete session" }));
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("The end cannot be before the session start")).not.toBeInTheDocument();
    expect(new Date(complete.mock.calls[0]![2].actualEndAt).getTime()).toBeGreaterThanOrEqual(new Date(Date.now() - 60_000).getTime());
  });
});
