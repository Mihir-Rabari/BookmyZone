import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const FULLSTACK_PORT = 3200;
/**
 * `--project=fullstack` drives the real backend (scripts/fullstack-up.mjs) with the real adapter build.
 * Every other run uses the mock adapter e2e build. The two never start together: the web server is picked
 * from the command line, because Playwright has one webServer list for all projects.
 */
const fullstack =
  process.env.BMZ_FULLSTACK_RUN === "1" || process.argv.some((a) => a === "--project=fullstack" || a === "fullstack");
// Workers re-read this file with a different argv: hand the decision to them through the environment.
if (fullstack) process.env.BMZ_FULLSTACK_RUN = "1";

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  fullyParallel: !fullstack,
  workers: fullstack ? 1 : undefined,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: fullstack ? `http://localhost:${FULLSTACK_PORT}` : `http://localhost:${PORT}`, trace: "retain-on-failure" },
  // The fullstack project exists only in a fullstack run, so a bare `playwright test` (mock server) never
  // lists it and 99-evidence.spec.ts cannot overwrite docs/fullstack-evidence.md.
  projects: fullstack
    ? [{ name: "fullstack", testDir: "./e2e/fullstack", use: { ...devices["Desktop Chrome"] } }]
    : [{ name: "chromium", testIgnore: /fullstack\//, use: { ...devices["Desktop Chrome"] } }],
  webServer: fullstack
    ? {
        // Real backend copy (embedded PostgreSQL, Redis, MFA required) plus the real adapter production build.
        command: "node scripts/fullstack-up.mjs",
        url: `http://localhost:${FULLSTACK_PORT}/login`,
        reuseExistingServer: process.env.FULLSTACK_REUSE === "1",
        timeout: 900_000,
        gracefulShutdown: { signal: "SIGTERM", timeout: 30_000 },
        env: { FULLSTACK_DIR: process.env.FULLSTACK_DIR ?? "/projects/sandbox/.bmz-fullstack" },
      }
    : {
        // Production build of the e2e target (BMZ_E2E=1, mock adapter, dist dir .next-e2e) served by
        // `next start`. Not `next dev`: the dev server compiles lazily and HMR/compile churn made
        // chunk requests abort (DECISIONS.md D-018). The normal `.next` build never contains the mock.
        command: `npm run build:e2e && npm run start:e2e -- -p ${PORT}`,
        url: `http://localhost:${PORT}/login`,
        reuseExistingServer: !process.env.CI,
        timeout: 300_000,
      },
});
