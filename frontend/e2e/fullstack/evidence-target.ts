/**
 * Where a fullstack run may write its evidence. Only a complete, green run replaces the committed docs/fullstack-evidence.md:
 * every numbered spec file (except 99-) recorded at least one test, nothing failed and nothing unexpected was logged.
 * Anything else (`--grep`, a single spec file, a failure) goes to test-results/fullstack-evidence-incomplete.md.
 * Pure, so scripts/evidence-target.test.ts can check it without a backend.
 */
export function evidenceTarget(input: { specFiles: string[]; recordedFiles: string[]; failed: number; unexpected: number }): { complete: boolean; missing: string[]; file: "docs/fullstack-evidence.md" | "test-results/fullstack-evidence-incomplete.md" } {
  const specs = input.specFiles.filter((f) => /^\d\d-.*\.spec\.ts$/.test(f) && !f.startsWith("99-"));
  const recorded = new Set(input.recordedFiles);
  const missing = specs.filter((f) => !recorded.has(f));
  const complete = specs.length > 0 && missing.length === 0 && input.failed === 0 && input.unexpected === 0;
  return { complete, missing, file: complete ? "docs/fullstack-evidence.md" : "test-results/fullstack-evidence-incomplete.md" };
}
