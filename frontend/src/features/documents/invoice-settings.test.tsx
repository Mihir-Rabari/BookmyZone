import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithMock, sessionMock } from "../payments/test-harness";

vi.mock("@/lib/auth/session", () => sessionMock());

// jsdom lacks the pointer APIs Radix Select uses.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.releasePointerCapture = () => undefined;
Element.prototype.scrollIntoView = () => undefined;

import { InvoiceSettingsPanel } from "./InvoiceSettingsPanel";

describe("InvoiceSettingsPanel", () => {
  it("shows the accountant notice and no prefilled tax values", async () => {
    renderWithMock(<InvoiceSettingsPanel />);
    expect(await screen.findByTestId("accountant-notice")).toHaveTextContent("Verify with your accountant");
    for (const label of ["Tax rate (%)", "GSTIN", "Place of supply", "HSN or SAC code"]) expect(screen.getByLabelText(label)).toHaveValue("");
    expect(screen.getByText(/never edited or reused after issue/)).toBeInTheDocument();
  });

  it("blocks a save with a rate but no GSTIN and sends all owner entered values otherwise", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<InvoiceSettingsPanel />);
    const update = vi.spyOn(real.documents, "updateSettings");
    await user.type(await screen.findByLabelText("Tax rate (%)"), "5");
    await user.click(screen.getByRole("button", { name: "Save invoice settings" }));
    expect(await screen.findByText("Enter the GSTIN")).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("GSTIN"), "22AAAAA0000A1Z5");
    await user.type(screen.getByLabelText("Place of supply"), "Karnataka");
    await user.type(screen.getByLabelText("HSN or SAC code"), "999692");
    await user.click(screen.getByRole("combobox", { name: "Prices are" }));
    await user.click(await screen.findByRole("option", { name: "Tax exclusive" }));
    await user.click(screen.getByRole("button", { name: "Save invoice settings" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][1]).toEqual({ taxRateBps: 500, taxRegistrationNumber: "22AAAAA0000A1Z5", placeOfSupply: "Karnataka", hsnSac: "999692", taxInclusive: false, yearStartMonth: 4 });
  });
});
