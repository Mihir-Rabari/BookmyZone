import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  fullyParallel: true,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Production build of the e2e target (BMZ_E2E=1, mock adapter, dist dir .next-e2e) served by
    // `next start`. Not `next dev`: the dev server compiles lazily and HMR/compile churn made
    // chunk requests abort (DECISIONS.md D-018). The normal `.next` build never contains the mock.
    command: `npm run build:e2e && npm run start:e2e -- -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  },
});
