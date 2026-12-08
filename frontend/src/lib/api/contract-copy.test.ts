import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The frontend vendors the backend contract (contracts/openapi.json) for its generated types and contract tests. The copy had
// drifted from the published one (missing requiresCheckinCode, payment.claimedUtr and payment.method among others), so the
// adapter tests validated fixtures against an old contract. In the monorepo checkout the two files must be identical.
const published = resolve(__dirname, "../../../../contracts/openapi.json");
const vendored = resolve(__dirname, "../../../contracts/openapi.json");

// A missing published file only skips the guard locally (frontend-only checkout); in CI it fails so the guard cannot go silent.
const mustExist = Boolean(process.env.CI);

describe.skipIf(!mustExist && !existsSync(published))("vendored OpenAPI contract", () => {
  it("is byte-identical to the published backend contract (copy it and run npm run api:generate)", () => {
    expect(readFileSync(vendored, "utf8") === readFileSync(published, "utf8")).toBe(true);
  });
});
