import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { STATUS_MAP, describeStatus, type StatusKind } from "@/design-system/patterns/status";
import { StatusBadge } from "./status-badge";

describe("status mapping", () => {
  it("every status has a label, tone and icon", () => {
    for (const kind of Object.keys(STATUS_MAP) as StatusKind[]) {
      for (const [value, d] of Object.entries(STATUS_MAP[kind])) {
        expect(d.label, `${kind}.${value}`).toBeTruthy();
        expect(d.tone).toMatch(/^(neutral|success|warning|danger|info|accent)$/);
        expect(d.icon).toBeTruthy();
      }
    }
  });

  it("covers all backend booking states", () => {
    expect(Object.keys(STATUS_MAP.booking).sort()).toEqual(
      ["cancelled", "completed", "confirmed", "expired", "live", "no_show", "pending_payment", "released_attention"],
    );
  });

  it("maps attention-worthy states to the danger tone with a text label", () => {
    expect(describeStatus("booking", "released_attention")).toMatchObject({ tone: "danger", label: "Needs attention" });
    expect(describeStatus("booking", "no_show").tone).toBe("danger");
    expect(describeStatus("payment", "captured").tone).toBe("success");
  });

  it("degrades unknown values to a neutral badge", () => {
    expect(describeStatus("booking", "some_new_state")).toMatchObject({ tone: "neutral", label: "some new state" });
  });

  it("renders text plus an icon so color is not the only cue", () => {
    const { container } = render(<StatusBadge kind="floor" value="offline" />);
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(container.querySelector("svg")).not.toBeNull();
    expect(container.firstElementChild).toHaveAttribute("data-status", "floor:offline");
  });
});
