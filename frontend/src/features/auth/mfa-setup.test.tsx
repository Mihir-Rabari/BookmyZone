import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MfaSetup } from "./mfa-setup";

const replace = vi.fn();
let status = "anonymous";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams("next=%2Fbookings"),
}));
vi.mock("@/lib/auth/session", () => ({ useSession: () => ({ status, session: null }) }));
vi.mock("@/features/auth/mfa-enrollment", () => ({ MfaEnrollment: () => <div data-testid="enrollment" /> }));

beforeEach(() => replace.mockClear());

describe("MfaSetup", () => {
  it("shows enrollment while no session exists yet", () => {
    status = "anonymous";
    render(<MfaSetup />);
    expect(screen.getByTestId("enrollment")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("never offers enrollment to an already authenticated (enrolled) session and leaves", () => {
    status = "authenticated";
    render(<MfaSetup />);
    expect(screen.queryByTestId("enrollment")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/bookings");
  });
});
