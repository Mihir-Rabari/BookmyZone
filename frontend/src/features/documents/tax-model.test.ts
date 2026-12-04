import { describe, expect, it } from "vitest";
import { ACCOUNTANT_NOTICE, emptyTaxDraft, validateTax } from "./tax-model";

const full = { rate: "9.5", gstin: "22AAAAA0000A1Z5", taxPlaceOfSupply: "29", taxHsnSac: "999692", taxHsnSacMembership: "" };

describe("tax configuration (U-8)", () => {
  it("has no prefilled rate and treats a blank form as no tax", () => {
    expect(emptyTaxDraft.rate).toBe("");
    expect(validateTax(emptyTaxDraft).values).toEqual({ taxRateBps: null, taxRegistrationNumber: null, taxPlaceOfSupply: null, taxHsnSac: null, taxHsnSacMembership: null, taxInclusive: true });
  });
  it("never assumes a rate: GSTIN without a rate keeps the rate null", () => {
    expect(validateTax({ ...emptyTaxDraft, gstin: "22AAAAA0000A1Z5" }).values?.taxRateBps).toBeNull();
  });
  it("accepts an owner entered configuration including a zero rate, always tax inclusive", () => {
    expect(validateTax(full).values).toEqual({ taxRateBps: 950, taxRegistrationNumber: "22AAAAA0000A1Z5", taxPlaceOfSupply: "29", taxHsnSac: "999692", taxHsnSacMembership: null, taxInclusive: true });
    expect(validateTax({ ...full, rate: "0" }).values).toMatchObject({ taxRateBps: 0, taxInclusive: true });
  });
  it("does not block a rate without GSTIN, place of supply or HSN (the server returns warnings)", () => {
    expect(validateTax({ ...emptyTaxDraft, rate: "5" }).errors).toEqual({});
  });
  it("checks the GSTIN format and normalizes case", () => {
    expect(validateTax({ ...full, gstin: "22aaaaa0000a1z5" }).values?.taxRegistrationNumber).toBe("22AAAAA0000A1Z5");
    for (const bad of ["123", "22AAAAA0000A1X5", "ZZAAAAA0000A1Z5x"]) expect(validateTax({ ...full, gstin: bad }).errors.taxRegistrationNumber, bad).toBeDefined();
  });
  it("checks place of supply (2 digits) and HSN or SAC codes (4 to 8 digits)", () => {
    expect(validateTax({ ...full, taxPlaceOfSupply: "Karnataka" }).errors.taxPlaceOfSupply).toBeDefined();
    expect(validateTax({ ...full, taxHsnSac: "12" }).errors.taxHsnSac).toBeDefined();
    expect(validateTax({ ...full, taxHsnSacMembership: "ABC123" }).errors.taxHsnSacMembership).toBeDefined();
    expect(validateTax({ ...full, rate: "100.5" }).errors.taxRateBps).toBeDefined();
  });
  it("carries a visible accountant notice", () => {
    expect(ACCOUNTANT_NOTICE).toMatch(/Verify with your accountant/);
  });
});
