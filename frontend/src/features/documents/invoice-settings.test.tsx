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

  it("sends owner entered values, saves a rate without GSTIN and then shows the server warnings", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<InvoiceSettingsPanel />);
    const update = vi.spyOn(real.documents, "updateSettings");
    await user.type(await screen.findByLabelText("Tax rate (%)"), "5");
    await user.type(screen.getByLabelText("Place of supply"), "Karnataka");
    await user.click(screen.getByRole("button", { name: "Save invoice settings" }));
    expect(await screen.findByText("Use the two digit GST state code")).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText("Place of supply"));
    await user.click(screen.getByRole("button", { name: "Save invoice settings" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("tax-warnings")).toHaveTextContent(/Verify with your accountant before issuing/);
    expect(screen.getByTestId("tax-warnings")).toHaveTextContent("GSTIN is not set");

    await user.type(screen.getByLabelText("GSTIN"), "22AAAAA0000A1Z5");
    await user.type(screen.getByLabelText("Place of supply"), "29");
    await user.type(screen.getByLabelText("HSN or SAC code"), "999692");
    await user.click(screen.getByRole("button", { name: "Save invoice settings" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1][1]).toEqual({ taxRateBps: 500, taxRegistrationNumber: "22AAAAA0000A1Z5", taxPlaceOfSupply: "29", taxHsnSac: "999692", taxHsnSacMembership: null, taxInclusive: true, yearStartMonth: 4 });
    await waitFor(() => expect(screen.queryByTestId("tax-warnings")).toBeNull());
  });

  it("offers no tax exclusive choice", async () => {
    renderWithMock(<InvoiceSettingsPanel />);
    await screen.findByLabelText("GSTIN");
    expect(screen.queryByText("Tax exclusive")).toBeNull();
    expect(screen.getByText(/tax exclusive pricing is not supported/i)).toBeInTheDocument();
  });
});
