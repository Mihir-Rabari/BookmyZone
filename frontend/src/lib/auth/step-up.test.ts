import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { isAuthFailure } from "@/lib/query/client";
import { isStepUpRequired, requestStepUp, setStepUpHandler } from "./step-up";

const stepUp = () => new ApiError({ status: 401, code: "MFA_REQUIRED", message: "x", details: { reason: "step_up_required" } });

describe("step-up", () => {
  let off: (() => void) | null = null;
  afterEach(() => off?.());

  it("is not treated as a lost session", () => {
    expect(isStepUpRequired(stepUp())).toBe(true);
    expect(isAuthFailure(stepUp())).toBe(false);
    expect(isAuthFailure(new ApiError({ status: 401, code: "AUTH_REQUIRED", message: "x" }))).toBe(true);
    expect(isAuthFailure(new ApiError({ status: 401, code: "MFA_REQUIRED", message: "x", details: { reason: "enrollment_required" } }))).toBe(true);
  });

  it("resolves false when nothing can ask for a code", async () => {
    expect(await requestStepUp()).toBe(false);
  });

  it("shares one prompt between concurrent requests", async () => {
    let calls = 0;
    off = setStepUpHandler(async () => {
      calls += 1;
      return true;
    });
    const [a, b] = await Promise.all([requestStepUp(), requestStepUp()]);
    expect([a, b, calls]).toEqual([true, true, 1]);
  });
});
