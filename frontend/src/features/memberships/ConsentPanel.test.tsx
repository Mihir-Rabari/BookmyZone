import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConsentPanel } from "./ConsentPanel";

const inr = (n: string) => ({ amountMinor: n, currency: "INR" });

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Provider mandate id/), "mandate-1");
  await user.type(screen.getByLabelText(/Scope/), "Renewal of Gold");
  await user.type(screen.getByLabelText(/Evidence reference/), "form-77");
}

describe("ConsentPanel", () => {
  it.each([
    ["none", "No autopay consent"],
    ["granted", "Autopay consent granted"],
    ["revoked", "Autopay consent revoked"],
  ] as const)("displays the %s state", (state, label) => {
    render(<ConsentPanel membership={{ autopayConsent: state, planName: "Gold" }} onChange={() => {}} />);
    expect(screen.getByTestId("consent-status")).toHaveTextContent(label);
  });

  it("states the autopay policy: no automatic retry, expiry at term end, attention case", () => {
    render(<ConsentPanel membership={{ autopayConsent: "none", planName: "Gold" }} onChange={() => {}} />);
    const policy = screen.getByLabelText("Autopay policy");
    expect(policy).toHaveTextContent("not retried automatically");
    expect(policy).toHaveTextContent("expires at the end of its term");
    expect(policy).toHaveTextContent("attention case");
  });

  it("records consent only with the mandate details and the explicit agreement", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ConsentPanel membership={{ autopayConsent: "none", planName: "Gold" }} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Record consent" }));
    const form = screen.getByRole("form", { name: "Record autopay consent" });
    await user.click(form.querySelector("button[type=submit]")!);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText("Enter the provider mandate id")).toBeInTheDocument();
    await fill(user);
    await user.click(form.querySelector("button[type=submit]")!);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText("Confirm the customer's explicit agreement")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /explicitly agreed/ }));
    await user.click(form.querySelector("button[type=submit]")!);
    expect(onChange).toHaveBeenCalledWith(true, { providerMandateId: "mandate-1", scope: "Renewal of Gold", evidenceRef: "form-77" });
  });

  it("revokes with the mandate details and no agreement checkbox", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ConsentPanel membership={{ autopayConsent: "granted", planName: "Gold" }} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Revoke consent" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    await fill(user);
    await user.click(screen.getByRole("form", { name: "Revoke autopay consent" }).querySelector("button[type=submit]")!);
    expect(onChange).toHaveBeenCalledWith(false, { providerMandateId: "mandate-1", scope: "Renewal of Gold", evidenceRef: "form-77" });
  });

  it("asks for fresh consent when the renewal price is higher than the consented price", () => {
    render(<ConsentPanel membership={{ autopayConsent: "granted", planName: "Gold", consentedRenewalPrice: inr("99900"), renewalPrice: inr("109900") }} onChange={() => {}} />);
    expect(screen.getByTestId("fresh-consent")).toHaveTextContent("fresh consent");
  });

  it("shows no price warning when the price is unchanged", () => {
    render(<ConsentPanel membership={{ autopayConsent: "granted", planName: "Gold", consentedRenewalPrice: inr("99900"), renewalPrice: inr("99900") }} onChange={() => {}} />);
    expect(screen.queryByTestId("fresh-consent")).toBeNull();
  });
});
