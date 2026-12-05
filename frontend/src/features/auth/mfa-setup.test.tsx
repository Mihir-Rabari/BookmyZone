import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
let state: { status: "loading" | "anonymous" | "authenticated"; mfaEnrollment: boolean } = { status: "anonymous", mfaEnrollment: false };
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }), useSearchParams: () => new URLSearchParams("next=/payments") }));
vi.mock("@/lib/auth/session", () => ({ useSession: () => state }));
vi.mock("@/features/auth/mfa-enrollment", () => ({ MfaEnrollment: () => <form aria-label="enroll" /> }));

import { MfaSetup } from "./mfa-setup";

beforeEach(() => replace.mockReset());

describe("MfaSetup guard (review caveat: enrolled users never reach the enrollment form)", () => {
  it("sends a signed out visitor, including an enrolled user without a session, to sign in", () => {
    state = { status: "anonymous", mfaEnrollment: false };
    render(<MfaSetup />);
    expect(screen.queryByRole("form", { name: "enroll" })).toBeNull();
    expect(replace).toHaveBeenCalledWith("/login?next=%2Fpayments");
  });

  it("sends an authenticated (enrolled and verified) session on without showing the form", () => {
    state = { status: "authenticated", mfaEnrollment: false };
    render(<MfaSetup />);
    expect(screen.queryByRole("form", { name: "enroll" })).toBeNull();
    expect(replace).toHaveBeenCalledWith("/payments");
  });

  it("shows nothing while the session is loading", () => {
    state = { status: "loading", mfaEnrollment: false };
    render(<MfaSetup />);
    expect(screen.queryByRole("form", { name: "enroll" })).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the form only when the backend says enrollment is pending after a password sign in", () => {
    state = { status: "anonymous", mfaEnrollment: true };
    render(<MfaSetup />);
    expect(screen.getByRole("form", { name: "enroll" })).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });
});
