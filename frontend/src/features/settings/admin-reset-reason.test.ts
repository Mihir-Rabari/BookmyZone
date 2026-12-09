import { describe, expect, it } from "vitest";
import { validateAdminReset } from "./AdminPasswordResetPanel";

const USER = "11111111-1111-4111-8111-111111111111";

describe("admin password reset form", () => {
  it("needs only the user id: the reason is optional", () => {
    expect(validateAdminReset(USER, "")).toEqual({});
    expect(validateAdminReset(USER, "  ")).toEqual({});
    expect(validateAdminReset(USER, "Locked out")).toEqual({});
  });
  it("still checks the user id and caps the reason at 500 characters", () => {
    expect(validateAdminReset("nope", "")).toHaveProperty("userId");
    expect(validateAdminReset(USER, "x".repeat(501))).toHaveProperty("reason");
  });
});
