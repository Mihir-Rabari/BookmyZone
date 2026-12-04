import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithMock } from "./test-harness";

let mfa = true;
vi.mock("@/lib/auth/session", () => ({
  useVenueId: () => "v-1",
  useVenue: () => ({ id: "v-1", name: "Venue", timezone: "Asia/Kolkata" }),
  useSession: () => ({ can: () => true, session: { mfaVerified: mfa }, venueId: "v-1" }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/x", useSearchParams: () => new URLSearchParams("detail=pay-1") }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

import { PaymentsScreen } from "./PaymentsScreen";

beforeEach(() => {
  mfa = true;
});

describe("refund override (U-11)", () => {
  it("needs a verified authenticator on the account and states that it is audited", async () => {
    mfa = false;
    renderWithMock(<PaymentsScreen />);
    const form = await screen.findByRole("form", { name: "Request refund" });
    expect(within(form).getByText(/MFA step-up/)).toBeInTheDocument();
    expect(within(form).getByText(/recorded in the audit log/)).toBeInTheDocument();
    expect(within(form).getByText(/admin override/)).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Request refund" })).toBeDisabled();
  });

  it("requires a reason of 10 characters and sends only the published fields", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<PaymentsScreen />);
    const refund = vi.spyOn(real.payments, "refund");
    const form = await screen.findByRole("form", { name: "Request refund" });
    await user.type(within(form).getByLabelText(/Reason/), "short one");
    await user.click(within(form).getByRole("button", { name: "Request refund" }));
    expect(await within(form).findByText(/needs a reason of at least 10/)).toBeInTheDocument();
    expect(refund).not.toHaveBeenCalled();
    await user.type(within(form).getByLabelText(/Reason/), " plus detail");
    await user.click(within(form).getByRole("button", { name: "Request refund" }));
    await waitFor(() => expect(refund).toHaveBeenCalledTimes(1));
    expect(refund.mock.calls[0][2]).toEqual({ amountMinor: expect.any(String), reason: "short one plus detail" });
  });
});
