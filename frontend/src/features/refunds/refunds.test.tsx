import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithMock, sessionMock } from "../payments/test-harness";

vi.mock("@/lib/auth/session", () => sessionMock());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/refunds",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./polling", () => ({
  IN_FLIGHT_REFUND: ["requested", "processing"],
  REFUND_POLL_MS: 5,
  REFUND_MAX_POLLS: 3,
  nextRefundPollDelay: (has: boolean, done: number) => (has && done < 3 ? 5 : false),
}));

import { RefundsScreen } from "./RefundsScreen";

const refund = { id: "rf-1", version: 1, paymentId: "pay-1", status: "processing", amount: { amountMinor: "50000", currency: "INR" }, reason: "Customer request", createdAt: "2025-01-01T10:00:00.000Z" };

beforeEach(() => vi.clearAllMocks());

describe("RefundsScreen", () => {
  it("polls a bounded number of times while a refund is processing, then stops", async () => {
    const list = vi.fn().mockResolvedValue({ items: [refund], nextCursor: null });
    renderWithMock(<RefundsScreen />, (api) => ({ ...api, refunds: { list } }));
    expect(await screen.findByText("Processing")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/Automatic updates stopped/)).toBeInTheDocument());
    const calls = list.mock.calls.length;
    expect(calls).toBeLessThanOrEqual(5);
    await new Promise((r) => setTimeout(r, 60));
    expect(list.mock.calls.length).toBe(calls);
  });

  it("shows the empty state", async () => {
    renderWithMock(<RefundsScreen />, (api) => ({ ...api, refunds: { list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }) } }));
    expect(await screen.findByText("No refunds")).toBeInTheDocument();
  });

  it("shows an error state", async () => {
    renderWithMock(<RefundsScreen />, (api) => ({ ...api, refunds: { list: vi.fn().mockRejectedValue(new Error("x")) } }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});
