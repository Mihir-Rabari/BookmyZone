import { defineConfig } from '@playwright/test';

// API-level e2e: the repository has no admin frontend, so tests use Playwright's APIRequestContext only.
export default defineConfig({
  testDir: './test/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: 0,
  reporter: [['list'], ['junit', { outputFile: 'reports/e2e-junit.xml' }]],
  outputDir: 'reports/e2e-artifacts',
  use: { baseURL: process.env.E2E_BASE_URL, extraHTTPHeaders: { origin: 'http://localhost:3000' } },
});
