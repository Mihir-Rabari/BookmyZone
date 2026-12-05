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
  const job = (status: string) => ({ id: "e1", type: "revenue", format: "csv", status, rowCount: null, expiresAt: null });

  it("queues, polls to ready and downloads the file from the base64 body", async () => {
    const user = userEvent.setup();
    const created: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob | MediaSource) => (created.push(b as Blob), "blob:mock"));
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const { real } = renderWithMock(<ExportPanel type="revenue" from="2025-01-01" to="2025-01-07" />);
    const spy = vi.spyOn(real.exports, "get");
    await user.click(screen.getByRole("button", { name: /Start export/ }));
    const button = await screen.findByRole("button", { name: /Download file/ }, { timeout: 3000 });
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
    await user.click(button);
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(await created[0].text()).toBe("id,type\n1,mock\n");
    click.mockRestore();
  });

  it("shows why a download failed", async () => {
    const user = userEvent.setup();
    renderWithMock(<ExportPanel type="revenue" from="2025-01-01" to="2025-01-07" />, (api) => ({
      ...api,
      exports: {
        create: async () => job("queued") as never,
        get: async () => job("succeeded") as never,
        download: async () => { throw new Error("Export has expired; create a new one"); },
      },
    }));
    await user.click(screen.getByRole("button", { name: /Start export/ }));
    await user.click(await screen.findByRole("button", { name: /Download file/ }));
    expect(await screen.findByText(/Could not download the file/)).toBeInTheDocument();
  });

  it("reports a failed job and stops polling", async () => {
    const user = userEvent.setup();
    const get = vi.fn().mockResolvedValue(job("failed"));
    renderWithMock(<ExportPanel type="revenue" from="2025-01-01" to="2025-01-07" />, (api) => ({
      ...api,
      exports: { ...api.exports, create: async () => job("queued") as never, get },
    }));
    await user.click(screen.getByRole("button", { name: /Start export/ }));
    expect(await screen.findByText("Failed")).toBeInTheDocument();
    const calls = get.mock.calls.length;
    await new Promise((r) => setTimeout(r, 80));
    expect(get.mock.calls.length).toBe(calls);
  });
});
