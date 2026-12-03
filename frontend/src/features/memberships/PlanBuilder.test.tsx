import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApiClient, type ApiClient } from "@/lib/api/client";
import { createMockTransport } from "@/lib/api/mock";
import type { MembershipPlan } from "@/lib/api/schemas";

let client: ApiClient;
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), getApiClient: () => client }));
vi.mock("@/lib/auth/session", () => ({ useVenueId: () => "v-1", useVenue: () => ({ id: "v-1", name: "V", timezone: "Asia/Kolkata" }) }));

import { PlanBuilder } from "./PlanBuilder";

const wrap = (ui: React.ReactElement) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>
);

beforeEach(() => {
  client = createApiClient(createMockTransport({ authenticated: true }));
});

// jsdom lacks these; Radix Select calls them when opened.
const proto = Element.prototype as unknown as Record<string, unknown>;
proto.hasPointerCapture ??= () => false;
proto.setPointerCapture ??= () => undefined;
proto.releasePointerCapture ??= () => undefined;
proto.scrollIntoView ??= () => undefined;

describe("PlanBuilder", () => {
  it("shows validation errors and does not submit an invalid plan", async () => {
    const onDone = vi.fn();
    render(wrap(<PlanBuilder onDone={onDone} />));
    await userEvent.click(screen.getByRole("button", { name: "Create plan" }));
    expect(await screen.findByText("Enter a plan name")).toBeInTheDocument();
    expect(screen.getByText("Enter a price such as 999 or 999.50")).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByTestId("pending-policy-notice")).toHaveTextContent(/pending policy/i);
  });

  it("builds a compound rule and saves it through the API", async () => {
    const onDone = vi.fn();
    render(wrap(<PlanBuilder onDone={onDone} />));
    await userEvent.type(screen.getByLabelText(/Plan name/), "Solo PC");
    await userEvent.type(screen.getByLabelText(/Price \(INR\)/), "499");
    await userEvent.click(screen.getByRole("button", { name: "Add rule" }));
    const rule = screen.getByRole("group", { name: "Rule 1" });
    await userEvent.type(within(rule).getByLabelText(/Rule name/), "Solo tactical");
    await waitFor(() => expect(within(rule).getByRole("checkbox", { name: "Gaming PC" })).toBeInTheDocument());
    await userEvent.click(within(rule).getByRole("checkbox", { name: "Gaming PC" }));
    await userEvent.click(within(within(rule).getByRole("group", { name: "Games" })).getByRole("checkbox", { name: "Tactical Squad" }));
    await userEvent.type(within(rule).getByLabelText(/Exact player count/), "1");
    await userEvent.type(within(rule).getByLabelText(/Included minutes/), "120");
    await userEvent.click(screen.getByRole("button", { name: "Create plan" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const saved = onDone.mock.calls[0][0] as MembershipPlan;
    expect(saved.ruleCount).toBe(1);
    expect(saved.rules[0].predicate).toMatchObject({ stationTypeIds: ["stype-2"], gameIds: ["g-3"], players: 1 });
    expect(saved.rules[0].effect).toEqual({ type: "included_minutes", minutes: 120 });
    expect(saved.price.amountMinor).toBe("49900");
  });

  it("returns eligibility and denial reasons from the API preview", async () => {
    const plan = (await client.resources.get("v-1", "membership-plans", "plan-2")) as MembershipPlan;
    render(wrap(<PlanBuilder plan={plan} onDone={() => {}} />));
    await userEvent.click(screen.getByRole("button", { name: "Check eligibility" }));
    // A station and a start are required: the server evaluates a concrete booking.
    expect(await screen.findByText("Enter when the booking starts")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("combobox", { name: /Station$/ }));
    await userEvent.click((await screen.findAllByRole("option")).find((o) => o.textContent !== "Choose a station")!);
    fireEvent.change(screen.getByLabelText(/^Start/), { target: { value: "2030-01-07T10:00" } });
    await userEvent.click(screen.getByRole("button", { name: "Check eligibility" }));
    const result = await screen.findByTestId("preview-result");
    expect(result).toHaveTextContent("Not eligible");
    expect(result).toHaveTextContent("Rules that did not apply");
    expect(result).toHaveTextContent("Solo GTA6 special tariff");
  });
});
