import { defineConfig, devices } from '@playwright/test';

/**
 * Tara's chart drawing, against a RUNNING isolated stack and LIVE bars.
 * Nothing here starts servers or fakes an API:
 *
 *   web  E2E_BASE_URL (default http://localhost:3100), proxying /api to
 *   api  on :4100, whose DATABASE_URL is an isolated Postgres (never shared dev data).
 *
 * The bars are real Binance klines reaching the browser through the API's
 * public `/crypto/candles` route, so every assertion here is structural: how
 * many levels today's bars support, and whether the fit concludes anything,
 * are properties of the market that morning. What is pinned is the shape of
 * the answer, the instrument surviving the request, and the one sentence
 * that must appear when the measurement came back inconclusive.
 *
 * Skipped as blocked-by-environment when the candle route cannot be reached,
 * rather than reported as a product failure.
 *
 * PLAYWRIGHT_CHROMIUM_PATH may point at an already-installed Chromium when the
 * bundled revision is not downloaded.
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
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {},
  },
});
