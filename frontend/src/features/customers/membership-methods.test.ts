import { describe, expect, it } from "vitest";
import { membershipMethodOptions } from "./membership-methods";

describe("membershipMethodOptions", () => {
  it("offers only cash when the venue lists cash and upi", () => {
    expect(membershipMethodOptions(["cash", "upi"]).map((o) => o.value)).toEqual(["cash"]);
  });
  it("never offers upi, even when it is the only method", () => {
    expect(membershipMethodOptions(["upi"]).map((o) => o.value)).toEqual(["cash"]);
  });
  it("adds razorpay only when the venue lists it", () => {
    expect(membershipMethodOptions(["cash", "upi", "razorpay"]).map((o) => o.value)).toEqual(["cash", "razorpay"]);
  });
});
