import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Research fundamentals from Dhan (owner decision 2026-12-23: Twelve Data is
 * for forex, not Research), against a RUNNING isolated stack, nothing stubbed:
 *   - the overview, published ratios and shareholding for a company equal what
 *     the stack's own bridge reads from Dhan's company-info endpoint;
 *   - financial statements say plainly that StartOva has no source for them;
 *   - an ETF says it is a fund, not a company;
 *   - search finds companies by name from the instrument master;
 *   - no screen mentions Twelve Data.
 *
 * Real market data (Dhan, via the bridge); no TEST DATA values are used.
 */

const BRIDGE = process.env.E2E_BRIDGE_URL || 'http://127.0.0.1:4610';

type Section<T> = { available: true; data: T; provenance: { source: string } } | { available: false; reason: string };
type Snapshot = {
  provider: string;
  overview: Section<{
    profile: { name: string; sector?: string; industry?: string; exchange: string };
    statistics: { marketCap?: number; vendorTrailingPe?: number; publishedRatios?: Array<{ key: string; value: number; industryValue?: number }> };
  }>;
  income: Section<unknown>;
  ownership: Section<{ categories: Array<{ holder: string; percent: number }> }>;
};

test('Research shows Dhan company data, says what has no source, and never Twelve Data', async ({ page }) => {
  test.setTimeout(240_000);

  expect((await page.request.get(`${API}/research/RELIANCE`)).status()).toBe(401);

  await registerAndVerify(page, newPerson('fundamentals'));
  const auth = { Authorization: `Bearer ${await accessToken(page)}` };

  // What Dhan itself says, through the stack's bridge.
  type Info = { info: { sections: Record<string, Record<string, string>> } | null };
  const info = (await (
    await page.request.get(`${BRIDGE}/companyinfo?symbol=RELIANCE&metrics=CO,RATIOS,SHP`, { headers: { 'x-startova-caller': 'e2e' } })
  ).json()) as Info;
  expect(info.info, 'the bridge answered with company info').toBeTruthy();
  const co = info.info!.sections.CO;
  const ratios = info.info!.sections.RATIOS;
  const shp = info.info!.sections.SHP;

  const snap = (await (await page.request.get(`${API}/research/RELIANCE?period=annual`, { headers: auth })).json()) as Snapshot;
  expect(snap.provider).toBe('dhan');
  expect(snap.overview.available, JSON.stringify(snap.overview)).toBe(true);
  if (!snap.overview.available) return;
  const { profile, statistics } = snap.overview.data;
  expect(snap.overview.provenance.source).toBe('dhan');
  expect(profile.sector).toBe(co.SECTOR);
  expect(profile.industry).toBe(co.INDUSTRY);
  expect(statistics.marketCap).toBeCloseTo(Number(co.MARKET_CAP) * 1e7, 0);
  expect(statistics.vendorTrailingPe).toBe(Number(ratios.PE_RATIO));
  const pb = statistics.publishedRatios?.find((r) => r.key === 'pb');
  expect(pb?.value).toBe(Number(ratios.PB_RATIO));
  expect(pb?.industryValue).toBe(Number(ratios.INDUSTRY_PB_RATIO));

  expect(snap.income.available).toBe(false);
  if (!snap.income.available) expect(snap.income.reason).toContain('no source for company financial statements');

  expect(snap.ownership.available).toBe(true);
  if (snap.ownership.available) {
    const promoters = snap.ownership.data.categories.find((c) => c.holder === 'Promoters');
    expect(promoters?.percent).toBe(Number(shp.PROMOTER_HOLDING));
  }

  const etf = (await (await page.request.get(`${API}/research/NIFTYBEES?period=annual`, { headers: auth })).json()) as Snapshot;
  expect(etf.overview.available).toBe(false);
  if (!etf.overview.available) expect(etf.overview.reason).toContain('exchange-traded fund, not a company');

  type Search = { results: Array<{ symbol: string; name: string }>; unavailableReason?: string };
  const search = (await (await page.request.get(`${API}/research/search?q=infosys`, { headers: auth })).json()) as Search;
  expect(search.unavailableReason).toBeUndefined();
  expect(search.results.map((r) => r.symbol)).toContain('INFY');

  // Research > Overview.
  await page.goto('/research?symbol=RELIANCE&section=overview');
  await passDisciplineGate(page);
  await expect(page.getByRole('heading', { name: profile.name })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(co.SECTOR, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Fundamental data provided by\s*dhan/i)).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/twelve\s*data/i);

  // Ratios: Dhan's published figures, with the industry column.
  await page.getByRole('tab', { name: 'Ratios' }).click();
  const published = page.getByTestId('published-ratios');
  await expect(published).toBeVisible();
  await expect(page.getByTestId('published-ratio-pb')).toContainText(`${Number(ratios.PB_RATIO).toFixed(2)}×`);
  await expect(page.getByTestId('published-ratio-pb')).toContainText(`${Number(ratios.INDUSTRY_PB_RATIO).toFixed(2)}×`);

  // Financials: the honest no-source sentence, not a vendor error.
  await page.getByRole('tab', { name: 'Financials' }).click();
  await expect(page.getByText(/no source for company financial statements yet/).first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/returned 403/);

  // An ETF.
  await page.goto('/research?symbol=NIFTYBEES&section=overview');
  await expect(page.getByText(/NIFTYBEES is an exchange-traded fund, not a company/).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('body')).not.toContainText(/twelve\s*data/i);

  // Search by company name.
  await page.getByRole('combobox', { name: 'Search for a company or symbol' }).fill('infosys');
  const option = page.getByRole('option').filter({ hasText: 'INFY' }).first();
  await expect(option).toBeVisible({ timeout: 20_000 });
  await option.click();
  await expect(page).toHaveURL(/symbol=INFY/);
});
