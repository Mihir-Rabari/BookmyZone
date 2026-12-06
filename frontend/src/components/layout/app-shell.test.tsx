import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./app-shell";

const setVenueId = vi.fn();
let venues = [
  { id: "v-1", name: "Zone One", timezone: "Asia/Kolkata" },
  { id: "v-2", name: "Zone Two", timezone: "Asia/Kolkata" },
];
vi.mock("@/lib/auth/session", () => ({
  useSession: () => ({ session: { user: { name: "A" }, venues }, venueId: "v-1", setVenueId, logout: vi.fn(), can: () => true }),
}));
vi.mock("@/lib/query/hooks", () => ({ useOpenAttentionCount: () => ({ data: 3 }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/overview", useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

// jsdom lacks these; Radix Select calls them when opened.
const proto = Element.prototype as unknown as Record<string, unknown>;
proto.hasPointerCapture ??= () => false;
proto.setPointerCapture ??= () => undefined;
proto.releasePointerCapture ??= () => undefined;
proto.scrollIntoView ??= () => undefined;

beforeEach(() => {
  setVenueId.mockClear();
  venues = [
    { id: "v-1", name: "Zone One", timezone: "Asia/Kolkata" },
    { id: "v-2", name: "Zone Two", timezone: "Asia/Kolkata" },
  ];
});

describe("AppShell venue selection", () => {
  it("shows the open attention count next to Attention Needed", () => {
    render(<AppShell>content</AppShell>);
    expect(screen.getAllByLabelText("3 open").length).toBeGreaterThan(0);
  });

  // Found while planning the real backend run: the session offered several venues but no way to choose one.
  it("lets a person with several venues switch between them", async () => {
    const user = userEvent.setup();
    render(<AppShell>content</AppShell>);
    await user.click(screen.getByRole("combobox", { name: "Venue" }));
    await user.click(await screen.findByRole("option", { name: "Zone Two" }));
    expect(setVenueId).toHaveBeenCalledWith("v-2");
  });

  it("shows only the venue name when there is one venue", () => {
    venues = [venues[0]!];
    render(<AppShell>content</AppShell>);
    expect(screen.queryByRole("combobox", { name: "Venue" })).toBeNull();
    expect(screen.getByText("Zone One")).toBeInTheDocument();
  });
});
