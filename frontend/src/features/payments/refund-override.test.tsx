import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithMock } from "./test-harness";

let owner = true;
let mfa = true;
vi.mock("@/lib/auth/session", () => ({
  useVenueId: () => "v-1",
  useVenue: () => ({ id: "v-1", name: "Venue", timezone: "Asia/Kolkata" }),
  useSession: () => ({ can: (p: string) => p !== "config.manage" || owner, session: { mfaVerified: mfa }, venueId: "v-1" }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/x", useSearchParams: () => new URLSearchParams("detail=pay-1") }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

import { PaymentsScreen } from "./PaymentsScreen";

beforeEach(() => {
  owner = true;
  mfa = true;
});

describe("refund override (U-11)", () => {
  it("is hidden from accounts without administrator authority", async () => {
    owner = false;
    renderWithMock(<PaymentsScreen />);
    await screen.findByRole("form", { name: "Request refund" });
    expect(screen.queryByLabelText(/Override the refund policy/)).toBeNull();
  });

  it("needs a verified authenticator on the account and states that it is audited", async () => {
    mfa = false;
    const user = userEvent.setup();
    renderWithMock(<PaymentsScreen />);
    const form = await screen.findByRole("form", { name: "Request refund" });
    expect(within(form).getByText(/MFA step-up/)).toBeInTheDocument();
    expect(within(form).getByText(/recorded in the audit log/)).toBeInTheDocument();
    await user.click(within(form).getByLabelText(/Override the refund policy/));
    expect(within(form).getByRole("button", { name: "Request refund" })).toBeDisabled();
  });

  it("requires a longer reason and sends the override flag", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<PaymentsScreen />);
    const refund = vi.spyOn(real.payments, "refund");
    const form = await screen.findByRole("form", { name: "Request refund" });
    await user.click(within(form).getByLabelText(/Override the refund policy/));
    await user.type(within(form).getByLabelText(/Reason/), "short one");
    await user.click(within(form).getByRole("button", { name: "Request refund" }));
    expect(await within(form).findByText(/An override needs a reason of at least/)).toBeInTheDocument();
    expect(refund).not.toHaveBeenCalled();
    await user.type(within(form).getByLabelText(/Reason/), " plus detail");
    await user.click(within(form).getByRole("button", { name: "Request refund" }));
    await waitFor(() => expect(refund).toHaveBeenCalledTimes(1));
    expect(refund.mock.calls[0][2]).toMatchObject({ override: true, reason: "short one plus detail" });
  });
});
