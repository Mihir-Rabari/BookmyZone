import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConsentPanel } from "./ConsentPanel";

describe("ConsentPanel", () => {
  it.each([
    ["none", "No autopay consent"],
    ["granted", "Autopay consent granted"],
    ["revoked", "Autopay consent revoked"],
  ] as const)("displays the %s state", (state, label) => {
    render(<ConsentPanel membership={{ autopayConsent: state, planName: "Gold" }} onChange={() => {}} />);
    expect(screen.getByTestId("consent-status")).toHaveTextContent(label);
  });

  it("records consent only after the customer agreement is ticked", async () => {
    const onChange = vi.fn();
    render(<ConsentPanel membership={{ autopayConsent: "none", planName: "Gold" }} onChange={onChange} />);
    await userEvent.click(screen.getByRole("button", { name: "Record consent" }));
    const dialog = screen.getByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Record consent" }));
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("checkbox", { name: /explicitly agreed/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Record consent" }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("revokes after confirmation", async () => {
    const onChange = vi.fn();
    render(<ConsentPanel membership={{ autopayConsent: "granted", planName: "Gold" }} onChange={onChange} />);
    await userEvent.click(screen.getByRole("button", { name: "Revoke consent" }));
    const dialog = screen.getByRole("alertdialog");
    await userEvent.click(Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Revoke consent")!);
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
