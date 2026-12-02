import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithMock, sessionMock } from "../payments/test-harness";

vi.mock("@/lib/auth/session", () => sessionMock());
vi.mock("./export-url", async (orig) => ({ ...(await orig<typeof import("./export-url")>()), EXPORT_POLL_MS: 10 }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/reports",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("recharts", async (orig) => {
  // jsdom has no layout; render children so legends and tables are testable.
  const actual = await orig<typeof import("recharts")>();
  return { ...actual, ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div style={{ width: 400, height: 300 }}>{children}</div> };
});

import { ExportPanel } from "./ExportPanel";
import { ReportsScreen } from "./ReportsScreen";

beforeEach(() => vi.clearAllMocks());

describe("ReportsScreen", () => {
  it("renders API data: summary, accessible data table and export controls", async () => {
    renderWithMock(<ReportsScreen />);
    expect(await screen.findByRole("heading", { level: 1, name: "Analytics and Reports" })).toBeInTheDocument();
    expect(await screen.findByText("Total revenue")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Revenue data" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Revenue: amounts/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Start export/ })).toBeEnabled();
  });

  it("shows an error state with retry when the report fails", async () => {
    renderWithMock(<ReportsScreen />, (api) => ({ ...api, reports: { get: vi.fn().mockRejectedValue(new Error("boom")) } }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("export job lifecycle", () => {
  it("queues, polls to ready and offers a safe download", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<ExportPanel type="revenue" from="2025-01-01" to="2025-01-07" />);
    const spy = vi.spyOn(real.exports, "get");
    await user.click(screen.getByRole("button", { name: /Start export/ }));
    const link = await screen.findByRole("link", { name: "Download file" }, { timeout: 3000 });
    expect(link.getAttribute("href")).toMatch(/^\/api\/v1\/venues\/v-1\/exports\/.+\/download$/);
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("rejects an unsafe download URL", async () => {
    const user = userEvent.setup();
    renderWithMock(<ExportPanel type="revenue" from="2025-01-01" to="2025-01-07" />, (api) => ({
      ...api,
      exports: {
        create: async () => ({ id: "e1", type: "revenue", format: "csv", status: "queued", downloadUrl: null, expiresAt: null }),
        get: async () => ({ id: "e1", type: "revenue", format: "csv", status: "succeeded", downloadUrl: "https://evil.test/file", expiresAt: null }),
      },
    }));
    await user.click(screen.getByRole("button", { name: /Start export/ }));
    await waitFor(() => expect(screen.getByText(/rejected as unsafe/)).toBeInTheDocument());
    expect(screen.queryByRole("link", { name: "Download file" })).toBeNull();
  });

  it("reports a failed job and stops polling", async () => {
    const user = userEvent.setup();
    const get = vi.fn().mockResolvedValue({ id: "e1", type: "revenue", format: "csv", status: "failed", downloadUrl: null, expiresAt: null });
    renderWithMock(<ExportPanel type="revenue" from="2025-01-01" to="2025-01-07" />, (api) => ({
      ...api,
      exports: { create: async () => ({ id: "e1", type: "revenue", format: "csv", status: "queued", downloadUrl: null, expiresAt: null }), get },
    }));
    await user.click(screen.getByRole("button", { name: /Start export/ }));
    expect(await screen.findByText("Failed")).toBeInTheDocument();
    const calls = get.mock.calls.length;
    await new Promise((r) => setTimeout(r, 80));
    expect(get.mock.calls.length).toBe(calls);
  });
});
