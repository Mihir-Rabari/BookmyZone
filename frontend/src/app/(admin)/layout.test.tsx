import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

let logout: () => Promise<void> = async () => undefined;
vi.mock("@/lib/auth/session", () => ({
  useSession: () => ({ status: "authenticated", mfaRequired: false, can: () => true, noVenueAccess: true, logout: () => logout() }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/overview",
  useSearchParams: () => new URLSearchParams(),
}));

import AdminLayout from "./layout";

describe("No venue access screen", () => {
  it("offers sign out and calls the session logout", async () => {
    const fn = vi.fn(async () => undefined);
    logout = fn;
    render(<AdminLayout><p>secret admin content</p></AdminLayout>);
    expect(await screen.findByText("No venue access")).toBeInTheDocument();
    expect(screen.queryByText("secret admin content")).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
  });

  it("explains a failed sign out and stays usable", async () => {
    logout = async () => {
      throw new Error("offline");
    };
    render(<AdminLayout><p>x</p></AdminLayout>);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(/Sign out failed\. You are still signed in/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeEnabled();
  });
});
