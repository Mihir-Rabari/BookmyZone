import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IncludedMinutesPanel } from "./IncludedMinutesPanel";
import { INCLUDED_LIFECYCLE, includedRemaining } from "./included-minutes";

describe("included minutes (U-5)", () => {
  it("lists reserve, consume, release and forfeit with the agreed triggers", () => {
    expect(INCLUDED_LIFECYCLE.map((l) => l.state)).toEqual(["Reserved", "Consumed", "Released", "Forfeited"]);
    const by = Object.fromEntries(INCLUDED_LIFECYCLE.map((l) => [l.state, l.rule]));
    expect(by.Reserved).toMatch(/booking is made/);
    expect(by.Consumed).toMatch(/session is completed/);
    expect(by.Released).toMatch(/cancelled/);
    expect(by.Forfeited).toMatch(/no-show is confirmed/);
  });

  it("keeps reserved minutes out of the remaining balance and never goes below zero", () => {
    expect(includedRemaining({ includedMinutes: 600, reservedMinutes: 60, redeemedMinutes: 120 })).toBe(420);
    expect(includedRemaining({ includedMinutes: 600, redeemedMinutes: 120 })).toBe(480);
    expect(includedRemaining({ includedMinutes: 60, reservedMinutes: 60, redeemedMinutes: 60 })).toBe(0);
  });

  it("shows the reserved figure and the lifecycle", () => {
    render(<IncludedMinutesPanel includedMinutes={600} reservedMinutes={60} redeemedMinutes={120} />);
    expect(screen.getByText("Reserved", { selector: "p, div, span, dt" })).toBeInTheDocument();
    expect(screen.getByLabelText("How included minutes are used")).toHaveTextContent("Forfeited: Lost when a no-show is confirmed.");
  });
});
