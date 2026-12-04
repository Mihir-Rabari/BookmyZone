import { describe, expect, it } from "vitest";
import { AUTOPAY_POLICY, needsFreshConsent, validateConsentDetails } from "./autopay-policy";

const inr = (n: string) => ({ amountMinor: n, currency: "INR" });

describe("autopay policy (U-3)", () => {
  it("states explicit consent, no automatic retry, expiry at term end, attention case and fresh consent", () => {
    const text = AUTOPAY_POLICY.join(" ");
    expect(text).toMatch(/explicit consent/);
    expect(text).toMatch(/not retried automatically/);
    expect(text).toMatch(/expires at the end of its term/);
    expect(text).toMatch(/attention case/);
    expect(text).toMatch(/fresh consent/);
  });

  it("requires fresh consent only when the server renewal price is above the consented price", () => {
    const base = { autopayConsent: "granted" as const };
    expect(needsFreshConsent({ ...base, consentedRenewalPrice: inr("99900"), renewalPrice: inr("109900") })).toBe(true);
    expect(needsFreshConsent({ ...base, consentedRenewalPrice: inr("99900"), renewalPrice: inr("99900") })).toBe(false);
    expect(needsFreshConsent({ ...base, consentedRenewalPrice: inr("99900"), renewalPrice: inr("89900") })).toBe(false);
    expect(needsFreshConsent({ ...base, consentedRenewalPrice: inr("99900"), renewalPrice: { amountMinor: "99900", currency: "USD" } })).toBe(true);
  });

  it("never claims an increase without consent or without both prices", () => {
    expect(needsFreshConsent({ autopayConsent: "none", consentedRenewalPrice: inr("1"), renewalPrice: inr("2") })).toBe(false);
    expect(needsFreshConsent({ autopayConsent: "revoked", consentedRenewalPrice: inr("1"), renewalPrice: inr("2") })).toBe(false);
    expect(needsFreshConsent({ autopayConsent: "granted", renewalPrice: inr("2") })).toBe(false);
  });

  it("requires only the mandate id; scope and evidence are optional", () => {
    expect(Object.keys(validateConsentDetails({ providerMandateId: "", scope: " ", evidenceRef: "" }))).toEqual(["providerMandateId"]);
    expect(validateConsentDetails({ providerMandateId: "m1" })).toEqual({});
    expect(validateConsentDetails({ providerMandateId: "m".repeat(201) }).providerMandateId).toBeTruthy();
    expect(validateConsentDetails({ providerMandateId: "m", scope: "s".repeat(201) }).scope).toBeTruthy();
  });
});
