import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setApiClientForTests } from "@/lib/api";
import { ApiError } from "@/lib/api/errors";
import type { Session } from "@/lib/api";
import { SessionProvider, useSession } from "./session";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

const venue = (id: string) => ({ id, name: `Venue ${id}`, timezone: "Asia/Kolkata" });
const base: Session = { user: { id: "u", name: "Asha", email: "a@b.c", role: "manager" }, venues: [], mfaVerified: true };

function setup(session: Session, logout: () => Promise<void> = async () => undefined) {
  setApiClientForTests({ auth: { session: async () => session, logout } } as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let ctx!: ReturnType<typeof useSession>;
  function Probe() {
    ctx = useSession();
    return <p data-testid="probe">{ctx.status}</p>;
  }
  render(
    <QueryClientProvider client={qc}>
      <SessionProvider>
        <Probe />
      </SessionProvider>
    </QueryClientProvider>,
  );
  return { qc, get: () => ctx };
}

describe("SessionProvider", () => {
  it("does not crash for a user without venues and flags no venue access", async () => {
    const { get } = setup(base);
    await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("authenticated"));
    expect(get().venueId).toBeNull();
    expect(get().noVenueAccess).toBe(true);
  });

  it("uses the role of the active venue and recomputes it when the venue changes", async () => {
    const { get } = setup({ ...base, venues: [venue("a"), venue("b")], venueRoles: { a: "owner", b: "manager" } });
    await waitFor(() => expect(get().venueId).toBe("a"));
    expect(get().noVenueAccess).toBe(false);
    expect(get().can("config.manage")).toBe(true);
    act(() => get().setVenueId("b"));
    await waitFor(() => expect(get().venueId).toBe("b"));
    expect(get().can("config.manage")).toBe(false);
    expect(get().can("finance.view")).toBe(true);
    expect(get().can("operations.manage")).toBe(true);
  });

  it("keeps the session when logout fails and surfaces the error", async () => {
    replace.mockClear();
    const { get } = setup({ ...base, venues: [venue("a")] }, async () => {
      throw new ApiError({ status: 0, code: "NETWORK", message: "offline" });
    });
    await waitFor(() => expect(get().status).toBe("authenticated"));
    await expect(get().logout()).rejects.toBeInstanceOf(ApiError);
    expect(replace).not.toHaveBeenCalled();
    expect(get().status).toBe("authenticated");
  });

  it("clears the session and routes to login when logout succeeds", async () => {
    replace.mockClear();
    const { get } = setup({ ...base, venues: [venue("a")] });
    await waitFor(() => expect(get().status).toBe("authenticated"));
    await act(() => get().logout());
    expect(replace).toHaveBeenCalledWith("/login");
    await waitFor(() => expect(get().status).toBe("anonymous"));
  });
});
