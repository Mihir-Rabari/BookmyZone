import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { REWARD_RULES, TARIFF_NOTE, rewardPreview } from "@/features/loyalty/reward-rules";
import type { Quote } from "@/lib/api/schemas";
import { QuoteBenefits } from "../QuoteBenefits";

const inr = (n: string) => ({ amountMinor: n, currency: "INR" });
const quote: Quote = {
  quoteId: "q",
  expiresAt: "2030-01-01T00:00:00.000Z",
  total: inr("10000"),
  eligibleBenefits: [],
  policyVersions: {},
  includedMinutes: 30,
  lines: [
    { label: "Station time (60 min)", amount: inr("20000"), rewardMinutes: 30, paidMinutes: 30, discount: inr("10000") },
    { label: "Accessory", amount: inr("5000") },
  ],
};

describe("reward preview (U-6, U-7)", () => {
  it("reads the reward and included minutes the server put on the quote", () => {
    expect(rewardPreview(quote)).toEqual({ rewardMinutes: 30, appliedLines: [{ label: "Station time (60 min)", rewardMinutes: 30 }], unaffectedLines: ["Accessory"], includedMinutes: 30 });
  });

  it("states earliest-expiring first, proportional on eligible lines after membership benefits, and premium access restrictions", () => {
    const text = REWARD_RULES.join(" ");
    expect(text).toMatch(/Earliest-expiring reward minutes are redeemed first/);
    expect(text).toMatch(/proportionally across the configured eligible lines, after membership benefits/);
    expect(text).toMatch(/Premium access restrictions still apply/);
  });

  it("renders the applied lines, the untouched lines, the included minutes and the rules", () => {
    render(<QuoteBenefits quote={quote} rewardRequested />);
    const box = screen.getByTestId("quote-benefits");
    expect(box).toHaveTextContent("Station time (60 min): 30 min of reward minutes");
    expect(box).toHaveTextContent("No reward minutes on: Accessory");
    expect(box).toHaveTextContent("Included membership minutes applied");
    expect(screen.getByLabelText("Reward rules")).toBeInTheDocument();
  });

  it("says so when reward minutes were requested but the server applied none", () => {
    render(<QuoteBenefits quote={{ ...quote, includedMinutes: undefined, lines: [{ label: "Station time (60 min)", amount: inr("20000") }] }} rewardRequested />);
    expect(screen.getByRole("status")).toHaveTextContent("applied no reward minutes");
  });

  it("states that the tariff is not rounded or prorated (U-1)", () => {
    render(<QuoteBenefits quote={quote} rewardRequested={false} />);
    expect(TARIFF_NOTE).toMatch(/Nothing is rounded or prorated/);
    expect(screen.getByTestId("quote-benefits")).toHaveTextContent(TARIFF_NOTE);
  });
});
