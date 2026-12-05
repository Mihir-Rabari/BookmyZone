import { describe, expect, it } from "vitest";
import { membershipMethodOptions } from "./membership-methods";

describe("membershipMethodOptions", () => {
  it("offers cash and upi when the venue lists them", () => {
    expect(membershipMethodOptions(["cash", "upi"]).map((o) => o.value)).toEqual(["cash", "upi"]);
  });
  it("always offers cash, even when the venue lists only upi", () => {
    expect(membershipMethodOptions(["upi"]).map((o) => o.value)).toEqual(["cash", "upi"]);
  });
  it("offers upi only when the venue lists it", () => {
    expect(membershipMethodOptions(["cash"]).map((o) => o.value)).toEqual(["cash"]);
  });
  it("adds razorpay only when the venue lists it", () => {
    expect(membershipMethodOptions(["cash", "upi", "razorpay"]).map((o) => o.value)).toEqual(["cash", "upi", "razorpay"]);
  });
});
