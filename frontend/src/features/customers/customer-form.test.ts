import { describe, expect, it } from "vitest";
import { customerFormSchema, toCustomerPayload } from "./customer-form";

describe("customer form", () => {
  it("requires a name and a valid phone", () => {
    expect(customerFormSchema.safeParse({ name: "", phone: "123", email: "" }).success).toBe(false);
    expect(customerFormSchema.safeParse({ name: "Asha", phone: "98000 00001", email: "" }).success).toBe(true);
  });
  it("accepts an empty email but rejects a malformed one", () => {
    expect(customerFormSchema.safeParse({ name: "A", phone: "9800000001", email: "nope" }).success).toBe(false);
    expect(customerFormSchema.safeParse({ name: "A", phone: "9800000001", email: "a@b.test" }).success).toBe(true);
  });
  it("normalises the payload", () => {
    expect(toCustomerPayload({ name: " Asha ", phone: "98000-00001", email: "" })).toEqual({ name: "Asha", phone: "9800000001", email: null });
  });
});
