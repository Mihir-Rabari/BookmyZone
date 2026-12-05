import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setApiClientForTests } from "@/lib/api";
import type { Session } from "@/lib/api";
import { changePasswordSchema, ChangePasswordForm } from "./change-password-form";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
let current: { status: string; session: Session | null } = { status: "authenticated", session: null };
vi.mock("@/lib/auth/session", () => ({ useSession: () => ({ ...current, logout: async () => undefined }) }));

const session = (mustChangePassword: boolean): Session => ({ user: { id: "u", name: "A", email: "a@b.c", role: "manager" }, venues: [], mfaVerified: false, mustChangePassword });

afterEach(() => {
  replace.mockClear();
  vi.restoreAllMocks();
});

function setup(changePassword = vi.fn().mockResolvedValue(undefined)) {
  current = { status: "authenticated", session: session(true) };
  setApiClientForTests({ auth: { changePassword } } as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChangePasswordForm />
    </QueryClientProvider>,
  );
  return { changePassword, user: userEvent.setup() };
}

describe("changePasswordSchema", () => {
  const ok = { currentPassword: "temp", newPassword: "long-enough-pass-1", confirm: "long-enough-pass-1" };
  it("accepts a valid change", () => expect(changePasswordSchema.safeParse(ok).success).toBe(true));
  it("rejects short, mismatching and unchanged passwords", () => {
    expect(changePasswordSchema.safeParse({ ...ok, newPassword: "short", confirm: "short" }).success).toBe(false);
    expect(changePasswordSchema.safeParse({ ...ok, confirm: "other-long-pass-12" }).success).toBe(false);
    expect(changePasswordSchema.safeParse({ ...ok, currentPassword: ok.newPassword }).success).toBe(false);
  });
});

describe("ChangePasswordForm", () => {
  it("validates before calling the API", async () => {
    const { changePassword, user } = setup();
    await user.type(screen.getByLabelText(/Temporary password/), "temp-pass");
    await user.type(screen.getByLabelText(/^New password/), "short");
    await user.type(screen.getByLabelText(/Confirm new password/), "different");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("Use at least 12 characters")).toBeTruthy();
    expect(screen.getByText("Passwords do not match")).toBeTruthy();
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("submits current and new password, then leaves the screen", async () => {
    const { changePassword, user } = setup();
    await user.type(screen.getByLabelText(/Temporary password/), "temp-pass");
    await user.type(screen.getByLabelText(/^New password/), "my-new-password-12");
    await user.type(screen.getByLabelText(/Confirm new password/), "my-new-password-12");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(changePassword).toHaveBeenCalledWith({ currentPassword: "temp-pass", newPassword: "my-new-password-12" });
  });

  it("shows the server error and stays on the screen", async () => {
    const { user } = setup(vi.fn().mockRejectedValue(new Error("boom")));
    await user.type(screen.getByLabelText(/Temporary password/), "temp-pass");
    await user.type(screen.getByLabelText(/^New password/), "my-new-password-12");
    await user.type(screen.getByLabelText(/Confirm new password/), "my-new-password-12");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
});
