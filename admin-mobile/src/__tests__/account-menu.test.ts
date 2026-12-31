import { describe, expect, it } from "vitest";
import { nextAccountMenu } from "@/features/fast/account-menu";

describe("shared-device account menu", () => {
  it("requires opening the account menu and explicit confirmation before sign-out", () => {
    expect(nextAccountMenu("closed", "confirm")).toBe("closed");
    expect(nextAccountMenu("closed", "open")).toBe("menu");
    expect(nextAccountMenu("menu", "confirm")).toBe("menu");
    expect(nextAccountMenu("menu", "ask")).toBe("confirm");
    expect(nextAccountMenu("confirm", "confirm")).toBe("signing-out");
  });

  it("can cancel before signing out without starting the logout operation", () => {
    expect(nextAccountMenu("menu", "close")).toBe("closed");
    expect(nextAccountMenu("confirm", "close")).toBe("closed");
  });

  it("blocks duplicate confirms, reopening and dismissing while logout is pending", () => {
    for (const event of ["confirm", "open", "ask", "close"] as const) {
      expect(nextAccountMenu("signing-out", event)).toBe("signing-out");
    }
    expect(nextAccountMenu("signing-out", "settled")).toBe("closed");
  });
});
