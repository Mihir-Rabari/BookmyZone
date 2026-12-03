import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setApiClientForTests } from "@/lib/api";
import { createApiClient } from "@/lib/api/client";
import { createMockTransport } from "@/lib/api/mock";
import { LoginForm } from "./login-form";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }), useSearchParams: () => new URLSearchParams("next=%2Fbookings") }));

afterEach(() => {
  vi.restoreAllMocks();
  replace.mockClear();
});

async function submit(result: Awaited<ReturnType<ReturnType<typeof createApiClient>["auth"]["login"]>>) {
  const api = createApiClient(createMockTransport({ authenticated: false }));
  vi.spyOn(api.auth, "login").mockResolvedValue(result);
  setApiClientForTests(api);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoginForm />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/Email/), "a@example.test");
  await user.type(screen.getByLabelText(/Password/), "password-1234");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("LoginForm", () => {
  it("sends an account without an authenticator to setup, keeping the destination", async () => {
    await submit({ status: "mfa_enrollment_required" });
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/mfa/setup?next=%2Fbookings"));
  });

  it("sends an enrolled account to the code step", async () => {
    await submit({ status: "mfa_required" });
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/mfa?next=%2Fbookings"));
  });
});
