import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setApiClientForTests } from "@/lib/api";
import { createApiClient } from "@/lib/api/client";
import { createMockTransport } from "@/lib/api/mock";
import { MfaEnrollment, secretOf } from "./mfa-enrollment";

let mfaVerified = false;
vi.mock("@/lib/auth/session", () => ({
  useSession: () => ({ session: { user: {}, venues: [], mfaVerified } }),
}));

function setup(enabled: boolean) {
  mfaVerified = enabled;
  const api = createApiClient(createMockTransport({ authenticated: true }));
  setApiClientForTests(api);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MfaEnrollment />
    </QueryClientProvider>,
  );
  return { api, qc, user: userEvent.setup() };
}

afterEach(() => vi.restoreAllMocks());

describe("MfaEnrollment", () => {
  it("parses the setup key from the provisioning URI", () => {
    expect(secretOf("otpauth://totp/BookMyZone:a@b.c?secret=ABC234&issuer=BookMyZone")).toBe("ABC234");
    expect(secretOf("not a uri")).toBe("");
  });

  it("enrolls: password, local QR, setup key, backup codes, then verifies the code", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { api, user } = setup(false);
    const enable = vi.spyOn(api.auth, "enableMfa");
    const verify = vi.spyOn(api.auth, "verifyMfa");
    expect(screen.getByText("Authenticator app is not set up")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Set up authenticator app" }));

    await user.type(screen.getByLabelText(/Current password/), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("The password is not correct")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();

    await user.clear(screen.getByLabelText(/Current password/));
    await user.type(screen.getByLabelText(/Current password/), "demo-password");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    const qr = await screen.findByRole("img", { name: "QR code for your authenticator app" });
    await waitFor(() => expect(qr.getAttribute("src")).toMatch(/^data:image\/png;base64,/));
    expect(screen.getByTestId("mfa-secret")).toHaveTextContent("JBSWY3DPEHPK3PXP");
    const codes = within(screen.getByRole("region", { name: "Backup codes" })).getAllByRole("listitem");
    expect(codes.length).toBe(4);
    expect(enable).toHaveBeenCalledWith({ password: "demo-password" });

    // Bad code is rejected inline and keeps the QR on screen.
    await user.type(screen.getByLabelText(/Authentication code/), "000000");
    await user.click(screen.getByRole("button", { name: "Verify and turn on" }));
    expect(await screen.findByText("The code is not correct")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "QR code for your authenticator app" })).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/Authentication code/));
    await user.type(screen.getByLabelText(/Authentication code/), "123456");
    await user.click(screen.getByRole("button", { name: "Verify and turn on" }));
    expect(await screen.findByText(/Authenticator app is on\. Keep your backup codes/)).toBeInTheDocument();
    expect(verify).toHaveBeenLastCalledWith({ code: "123456" });
    expect(screen.queryByRole("img")).toBeNull();
    // The QR is drawn in the browser: no network request carried the secret anywhere.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("validates the code format before calling the API", async () => {
    const { api, user } = setup(false);
    const verify = vi.spyOn(api.auth, "verifyMfa");
    await user.click(screen.getByRole("button", { name: "Set up authenticator app" }));
    await user.type(screen.getByLabelText(/Current password/), "demo-password");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("img", { name: "QR code for your authenticator app" });
    await user.type(screen.getByLabelText(/Authentication code/), "12ab");
    await user.click(screen.getByRole("button", { name: "Verify and turn on" }));
    expect(await screen.findByText("Enter the 6 digit code")).toBeInTheDocument();
    expect(verify).not.toHaveBeenCalled();
  });

  it("shows the QR again for an enrolled account without backup codes", async () => {
    const { api, user } = setup(true);
    const getUri = vi.spyOn(api.auth, "getTotpUri");
    expect(screen.getByText("Authenticator app is on")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show QR code" }));
    await user.type(screen.getByLabelText(/Current password/), "demo-password");
    await user.click(screen.getByRole("button", { name: "Show QR code", description: "" }));
    expect(await screen.findByRole("img", { name: "QR code for your authenticator app" })).toBeInTheDocument();
    expect(getUri).toHaveBeenCalledWith({ password: "demo-password" });
    expect(screen.queryByRole("region", { name: "Backup codes" })).toBeNull();
  });

  it("turns the authenticator off after confirming the password", async () => {
    const { api, user } = setup(true);
    const disable = vi.spyOn(api.auth, "disableMfa");
    await user.click(screen.getByRole("button", { name: "Turn off" }));
    await user.type(screen.getByLabelText(/Current password/), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Turn off" }));
    expect(await screen.findByText("The password is not correct")).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/Current password/));
    await user.type(screen.getByLabelText(/Current password/), "demo-password");
    await user.click(screen.getByRole("button", { name: "Turn off" }));
    expect(await screen.findByText("Authenticator app turned off.")).toBeInTheDocument();
    expect(disable).toHaveBeenLastCalledWith({ password: "demo-password" });
  });
});
