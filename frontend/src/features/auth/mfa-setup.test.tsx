import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MfaSetup } from "./mfa-setup";

const replace = vi.fn();
let status = "anonymous";
let mfaEnrollment = false;
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams("next=%2Fbookings"),
}));
vi.mock("@/lib/auth/session", () => ({ useSession: () => ({ status, mfaEnrollment, session: null }) }));
vi.mock("@/features/auth/mfa-enrollment", () => ({ MfaEnrollment: () => <div data-testid="enrollment" /> }));

beforeEach(() => replace.mockClear());

describe("MfaSetup", () => {
  it("shows enrollment while the backend says enrollment is pending", () => {
    status = "anonymous";
    mfaEnrollment = true;
    render(<MfaSetup />);
    expect(screen.getByTestId("enrollment")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("never offers enrollment to a signed out visitor or an enrolled user without a session: goes to sign in", () => {
    status = "anonymous";
    mfaEnrollment = false;
    render(<MfaSetup />);
    expect(screen.queryByTestId("enrollment")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/login?next=%2Fbookings");
  });

  it("renders nothing while the session is loading", () => {
    status = "loading";
    mfaEnrollment = false;
    render(<MfaSetup />);
    expect(screen.queryByTestId("enrollment")).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("never offers enrollment to an already authenticated (enrolled) session and leaves", () => {
    status = "authenticated";
    mfaEnrollment = false;
    render(<MfaSetup />);
    expect(screen.queryByTestId("enrollment")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/bookings");
  });
});
