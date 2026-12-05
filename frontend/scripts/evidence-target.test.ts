import { describe, expect, it } from "vitest";
import { evidenceTarget } from "../e2e/fullstack/evidence-target";

const specs = ["00-auth.spec.ts", "10-routes.spec.ts", "75-flows.spec.ts", "99-evidence.spec.ts", "support.ts", "evidence-target.ts"];
const all = ["00-auth.spec.ts", "10-routes.spec.ts", "75-flows.spec.ts"];

describe("fullstack evidence target (review caveat: partial runs must not overwrite the committed evidence)", () => {
  it("writes the committed file only for a complete green run", () => {
    expect(evidenceTarget({ specFiles: specs, recordedFiles: all, failed: 0, unexpected: 0 })).toEqual({ complete: true, missing: [], file: "docs/fullstack-evidence.md" });
  });
  it("a partial run (one spec file or --grep) writes the incomplete file", () => {
    const r = evidenceTarget({ specFiles: specs, recordedFiles: ["75-flows.spec.ts"], failed: 0, unexpected: 0 });
    expect(r.file).toBe("test-results/fullstack-evidence-incomplete.md");
    expect(r.missing).toEqual(["00-auth.spec.ts", "10-routes.spec.ts"]);
  });
  it("a run with failures or unexpected errors writes the incomplete file", () => {
    expect(evidenceTarget({ specFiles: specs, recordedFiles: all, failed: 1, unexpected: 0 }).complete).toBe(false);
    expect(evidenceTarget({ specFiles: specs, recordedFiles: all, failed: 0, unexpected: 2 }).complete).toBe(false);
  });
  it("no spec files at all is never complete", () => {
    expect(evidenceTarget({ specFiles: [], recordedFiles: [], failed: 0, unexpected: 0 }).complete).toBe(false);
  });
});
