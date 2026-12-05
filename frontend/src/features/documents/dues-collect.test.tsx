import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "@/lib/api/client";
import { createMockTransport } from "@/lib/api/mock";
import { renderWithMock, sessionMock } from "../payments/test-harness";

vi.mock("@/lib/auth/session", () => sessionMock());
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

import { CustomerDuesPanel } from "./DuesPanel";
import { useCustomerDues } from "./hooks";

/** The mock seed is deterministic, so a separate instance names the customer whose dues the rendered one holds. */
const seededDues = () => createApiClient(createMockTransport({ authenticated: true })).dues.list("v-1");

function Panel({ customerId }: { customerId: string }) {
  return <CustomerDuesPanel customerId={customerId} query={useCustomerDues(customerId)} />;
}

describe("customer dues collection (U-9)", () => {
  it("shows payment status per due item and refuses more than the total owed", async () => {
    const user = userEvent.setup();
    const all = await seededDues();
    expect(all.items.length).toBeGreaterThan(0);
    expect(["unpaid", "partially_paid"]).toContain(all.items[0].paymentStatus);
    const { real } = renderWithMock(<Panel customerId={all.items[0].customerId} />);
    const collect = vi.spyOn(real.dues, "collectCash");
    expect((await screen.findAllByTestId("payment-status")).length).toBeGreaterThan(0);
    const form = await screen.findByRole("form", { name: "Collect cash against dues" });
    await user.type(within(form).getByLabelText(/Cash collected/), "99999999");
    await user.click(within(form).getByRole("button", { name: "Collect cash" }));
    expect(await within(form).findByText(/Cannot exceed/)).toBeInTheDocument();
    expect(collect).not.toHaveBeenCalled();
  });

  it("sends the amount in minor units, reports what is still due and applies it to the dues", async () => {
    const user = userEvent.setup();
    const all = await seededDues();
    const first = all.items[0];
    const { real } = renderWithMock(<Panel customerId={first.customerId} />);
    const collect = vi.spyOn(real.dues, "collectCash");
    const form = await screen.findByRole("form", { name: "Collect cash against dues" });
    await user.type(within(form).getByLabelText(/Cash collected/), "1.00");
    await user.click(within(form).getByRole("button", { name: "Collect cash" }));
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    expect(collect.mock.calls[0][2]).toEqual({ amountMinor: "100" });
    const after = await real.dues.forCustomer("v-1", first.customerId);
    expect(BigInt(after.totalDue.amountMinor)).toBe(BigInt(all.items.filter((i) => i.customerId === first.customerId).reduce((a, i) => a + BigInt(i.due.amountMinor), 0n)) - 100n);
  });
});
