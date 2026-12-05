import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, setApiClientForTests } from "@/lib/api";
import { createApiClient } from "@/lib/api/client";
import { createMockTransport } from "@/lib/api/mock";
import { MfaForm } from "./mfa-form";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }), useSearchParams: () => new URLSearchParams() }));

function setup(error: ApiError) {
  const api = createApiClient(createMockTransport({ authenticated: false }));
  vi.spyOn(api.auth, "verifyMfa").mockRejectedValue(error);
  setApiClientForTests(api);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MfaForm />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

afterEach(() => {
  vi.restoreAllMocks();
  replace.mockClear();
});

describe("MfaForm", () => {
  // Found against the real backend: Better Auth answers a wrong code with 401 INVALID_CODE.
  it("keeps the person on the form when the code is wrong", async () => {
    const user = setup(new ApiError({ status: 401, code: "INVALID_CODE", message: "Invalid code" }));
    await user.type(screen.getByLabelText(/Authentication code/), "000000");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByText(/That code is not correct/)).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("sends the person back to sign in when the sign in has expired", async () => {
    const user = setup(new ApiError({ status: 401, code: "INVALID_TWO_FACTOR_COOKIE", message: "expired" }));
    await user.type(screen.getByLabelText(/Authentication code/), "000000");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
  });
});
