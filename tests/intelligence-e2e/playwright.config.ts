import { defineConfig, devices } from '@playwright/test';

/**
 * StartOva Intelligence journey against a RUNNING isolated stack.
 * Nothing here starts servers or fakes an API:
 *
 *   web  E2E_BASE_URL (default http://localhost:3100)
 *   api  E2E_API_URL  (default http://localhost:4100), whose DATABASE_URL is a
 *        throwaway Postgres (never the shared dev database).
 *
 * E2E_SERVICE_TOKEN must equal the API's SENTINEL_SERVICE_TOKEN on that stack.
 * The journey uses it to send labelled test telemetry through the real ingest
 * route, so the privacy rules of the customer projection are checked end to end.
 *
 * PLAYWRIGHT_CHROMIUM_PATH may point at an already-installed Chromium.
 * Use localhost, not 127.0.0.1: some antivirus tools reset Next's dev socket on 127.0.0.1.
 */
export default defineConfig({
  testDir: './specs',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:3100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    viewport: { width: 1600, height: 1000 },
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {},
  },
});
