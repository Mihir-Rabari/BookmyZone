import { describe, expect, it } from "vitest";
import { ACCOUNTANT_NOTICE, emptyTaxDraft, validateTax } from "./tax-model";

const full = { rate: "9.5", gstin: "22AAAAA0000A1Z5", placeOfSupply: "Karnataka", hsnSac: "999692", inclusive: "exclusive" as const };

describe("tax configuration (U-8)", () => {
  it("has no prefilled rate and treats a blank form as no tax", () => {
    expect(emptyTaxDraft.rate).toBe("");
    expect(validateTax(emptyTaxDraft).values).toEqual({ taxRateBps: null, taxRegistrationNumber: null, placeOfSupply: null, hsnSac: null, taxInclusive: null });
  });
  it("requires the owner to enter a rate once any tax field is filled", () => {
    const r = validateTax({ ...full, rate: "" });
    expect(r.values).toBeNull();
    expect(r.errors.taxRateBps).toMatch(/No rate is assumed/);
  });
  it("accepts an owner entered configuration including a zero rate", () => {
    expect(validateTax(full).values).toEqual({ taxRateBps: 950, taxRegistrationNumber: "22AAAAA0000A1Z5", placeOfSupply: "Karnataka", hsnSac: "999692", taxInclusive: false });
    expect(validateTax({ ...full, rate: "0", inclusive: "inclusive" }).values).toMatchObject({ taxRateBps: 0, taxInclusive: true });
  });
  it("checks the GSTIN format and normalizes case", () => {
    expect(validateTax({ ...full, gstin: "22aaaaa0000a1z5" }).values?.taxRegistrationNumber).toBe("22AAAAA0000A1Z5");
    for (const bad of ["", "123", "22AAAAA0000A1X5", "ZZAAAAA0000A1Z5x"]) expect(validateTax({ ...full, gstin: bad }).errors.taxRegistrationNumber, bad).toBeDefined();
  });
  it("requires place of supply, a 4 to 8 digit HSN or SAC code and the inclusive choice", () => {
    expect(validateTax({ ...full, placeOfSupply: "" }).errors.placeOfSupply).toBeDefined();
    expect(validateTax({ ...full, hsnSac: "12" }).errors.hsnSac).toBeDefined();
    expect(validateTax({ ...full, hsnSac: "ABC123" }).errors.hsnSac).toBeDefined();
    expect(validateTax({ ...full, inclusive: "" }).errors.taxInclusive).toBeDefined();
    expect(validateTax({ ...full, rate: "100.5" }).errors.taxRateBps).toBeDefined();
  });
  it("carries a visible accountant notice", () => {
    expect(ACCOUNTANT_NOTICE).toMatch(/Verify with your accountant/);
  });
});

describe("validateTax without the unpublished GST fields", () => {
  const base = { ...emptyTaxDraft, rate: "5", gstin: "22AAAAA0000A1Z5" };
  it("needs only the rate and the GSTIN and never returns the unpublished fields", () => {
    const r = validateTax(base, false);
    expect(r.errors).toEqual({});
    expect(r.values).toEqual({ taxRateBps: 500, taxRegistrationNumber: "22AAAAA0000A1Z5", placeOfSupply: null, hsnSac: null, taxInclusive: null });
  });
  it("still requires the GSTIN with a rate", () => {
    expect(validateTax({ ...emptyTaxDraft, rate: "5" }, false).errors.taxRegistrationNumber).toBeTruthy();
  });
  it("still requires every field when the backend publishes them", () => {
    expect(Object.keys(validateTax(base, true).errors).sort()).toEqual(["hsnSac", "placeOfSupply", "taxInclusive"]);
  });
});
