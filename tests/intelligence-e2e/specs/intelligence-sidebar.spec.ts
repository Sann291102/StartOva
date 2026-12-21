import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * StartOva Intelligence in the main navigation, against a RUNNING isolated
 * stack (web E2E_BASE_URL, API E2E_API_URL). Nothing is stubbed: the API reads
 * whatever live-feed bridge it is configured with (DHAN_LIVE_URL), and the
 * browser reads the same bridge through the web app's /feed proxy.
 *
 * It proves:
 *   - Intelligence is a sidebar item with the core areas, marked PRO, and a
 *     click opens the full screen with the item active and the top bar titled;
 *   - the same on a phone-sized screen, through the navigation drawer;
 *   - a signed-in customer without access sees the item, and the page shows
 *     the locked view while every /workstation data route answers 403;
 *   - signed out, the page bounces to sign-in and the API answers 401;
 *   - the market brief reads index structure (or says why not) and can put the
 *     index on the chart workspace; no price-shaped text in the structure read.
 *
 * Set E2E_EXPECT_STRUCTURE=1 when the stack's structure scan has run (it then
 * requires a NIFTY read rather than accepting a reason). Say in the report
 * whether the bridge served live ticks or the last session's recorded data.
 */
const EXPECT_STRUCTURE = process.env.E2E_EXPECT_STRUCTURE === '1';
const PRICE_SHAPED = /\d[\d,]*\.\d{2}/;

/** An anonymous GET, waiting out the API's per-IP limit once if an earlier spec spent it. */
async function anonStatus(request: APIRequestContext, url: string): Promise<number> {
  let res = await request.get(url);
  if (res.status() === 429) {
    await new Promise((r) => setTimeout(r, 65_000));
    res = await request.get(url);
  }
  return res.status();
}

function sidebar(page: Page) {
  return page.locator('aside[aria-label="Primary navigation"]');
}

async function subscriber(page: Page, tag: string) {
  const person = newPerson(tag);
  await registerAndVerify(page, person);
  const token = await accessToken(page);
  // The public setup code: the real product path to Sentinel Pro, which carries Intelligence while the add-on gate is off.
  const redeem = await page.request.post(`${API}/entitlements/redeem`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { code: 'startovasetup100' },
  });
  expect(redeem.status(), await redeem.text()).toBeLessThan(300);
  return { person, token };
}

test.describe('Intelligence in the sidebar', () => {
  test('signed out: the page bounces to sign-in and the API refuses', async ({ page, request }) => {
    expect(await anonStatus(request, `${API}/workstation/market`)).toBe(401);
    expect(await anonStatus(request, `${API}/workstation/access`)).toBe(401);
    expect(await anonStatus(request, `${API}/workstation/pipeline`)).toBe(401);
    expect(await anonStatus(request, `${API}/workstation/decisions`)).toBe(401);
    expect(await anonStatus(request, `${API}/workstation/agents/intelligence/zone-detector`)).toBe(401);
    await page.goto('/intelligence');
    await expect(page).not.toHaveURL(/\/intelligence$/);
  });

  test('a subscriber opens Intelligence from the sidebar, desktop and phone', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    // Signup is throttled to a few a minute on this API; earlier specs may have spent it.
    await new Promise((r) => setTimeout(r, 15_000));
    const { token } = await subscriber(page, 'sidebar');

    await page.goto('/dashboard');
    await passDisciplineGate(page);
    const nav = sidebar(page);
    const item = nav.getByRole('link', { name: /^Intelligence/ });
    await expect(item).toBeVisible();
    await expect(item).toContainText('PRO');

    // Order in the rail: the core areas first, then Intelligence, then AI Sentinel.
    const labels = (await nav.locator('ul').first().getByRole('link').allInnerTexts()).map((t) => t.split('\n')[0].trim());
    const at = labels.indexOf('Intelligence');
    for (const core of ['Home', 'Markets', 'Portfolio', 'Trade']) expect(labels.indexOf(core)).toBeLessThan(at);
    expect(at).toBeLessThan(labels.indexOf('AI Sentinel'));

    await item.click();
    await expect(page).toHaveURL(/\/intelligence$/);
    await passDisciplineGate(page);
    await expect(page.getByTestId('intel-screen')).toBeVisible();
    await expect(item).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: /^AI Sentinel/ })).not.toHaveAttribute('aria-current', 'page');
    await expect(page.locator('header h1, h1').filter({ hasText: /^Intelligence$/ }).first()).toBeVisible();
    await page.screenshot({ path: 'test-results/sidebar-01-desktop.png' });

    // The API agrees with the page: this account may read the data routes.
    const market = await page.request.get(`${API}/workstation/market`, { headers: { Authorization: `Bearer ${token}` } });
    expect(market.status()).toBe(200);

    // Collapsed rail: the icon stays, with the label as its tooltip. Keyboard, not a click:
    // in `next dev` the framework's dev-tools badge (wider when it lists issues) sits over this corner.
    const collapse = nav.getByRole('button', { name: 'Collapse sidebar' });
    await collapse.focus();
    await collapse.press('Enter');
    await expect(nav.locator('a[href="/intelligence"]')).toHaveAttribute('title', 'Intelligence');
    await expect(nav.locator('a[href="/intelligence"]')).toHaveAttribute('aria-current', 'page');
    // Keyboard, not a click: in `next dev` the framework's dev-tools badge sits over this corner.
    const expand = nav.getByRole('button', { name: 'Expand sidebar' });
    await expand.focus();
    await expand.press('Enter');
    await expect(nav.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();

    // Phone: through the navigation drawer.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard');
    await passDisciplineGate(page);
    await page.getByRole('button', { name: 'Open navigation' }).click();
    const phoneItem = sidebar(page).getByRole('link', { name: /^Intelligence/ });
    await expect(phoneItem).toBeVisible();
    await phoneItem.click();
    await expect(page).toHaveURL(/\/intelligence$/);
    await expect(page.getByTestId('intel-screen')).toBeVisible();
    await expect(phoneItem).not.toBeInViewport(); // the drawer closed after navigating
    await page.screenshot({ path: 'test-results/sidebar-02-phone.png', fullPage: false });
    await ctx.close();
  });

  test('a customer without access sees the item, the locked view, and 403 from the data routes', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const person = newPerson('nosub');
    // Signup is throttled to a few a minute on this API.
    await new Promise((r) => setTimeout(r, 15_000));
    await registerAndVerify(page, person);
    const token = await accessToken(page);

    await page.goto('/dashboard');
    await passDisciplineGate(page);
    const item = sidebar(page).getByRole('link', { name: /^Intelligence/ });
    await expect(item).toBeVisible();
    await item.click();
    await expect(page).toHaveURL(/\/intelligence$/);
    await expect(page.getByTestId('intel-locked')).toBeVisible();
    await expect(page.getByTestId('intel-screen')).toHaveCount(0);
    await expect(item).toHaveAttribute('aria-current', 'page');

    const auth = { headers: { Authorization: `Bearer ${token}` } };
    const access = await page.request.get(`${API}/workstation/access`, auth);
    expect(access.status()).toBe(200);
    expect((await access.json()).allowed).toBe(false);
    for (const path of ['/workstation/market', '/workstation/market?rows=all', '/workstation/pipeline', '/workstation/agents', '/workstation/core', '/workstation/chart/NIFTY', '/workstation/evidence/RELIANCE', '/workstation/decisions', '/workstation/agents/intelligence/zone-detector']) {
      expect((await page.request.get(`${API}${path}`, auth)).status(), path).toBe(403);
    }
    await page.screenshot({ path: 'test-results/sidebar-03-locked.png' });
    await ctx.close();
  });

  test('the market brief reads index structure and charts the index', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await new Promise((r) => setTimeout(r, 15_000));
    const { token } = await subscriber(page, 'indexread');

    const res = await page.request.get(`${API}/workstation/market`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status()).toBe(200);
    const intel = await res.json();
    if (intel.status === 'ok') {
      const idx = intel.indexStructure as Array<{ symbol: string; bull: { status: string; state?: { label: string }; working?: string[] }; bear: { status: string } }>;
      expect(Array.isArray(idx)).toBe(true);
      for (const s of idx) {
        for (const side of [s.bull, s.bear] as Array<{ status: string; state?: { label: string }; working?: string[] }>) {
          if (side.status !== 'ok') continue;
          for (const line of [...(side.working ?? []), side.state?.label ?? '']) expect(PRICE_SHAPED.test(line), line).toBe(false);
        }
      }
      if (EXPECT_STRUCTURE) expect(idx.find((s) => s.symbol === 'NIFTY')?.bull.status).toBe('ok');
    }

    await page.goto('/intelligence');
    await passDisciplineGate(page);
    await expect(page.getByTestId('intel-screen')).toBeVisible();
    const brief = page.getByTestId('intel-market-brief');
    const structure = brief.getByTestId('intel-brief-structure');
    await expect(structure).toBeVisible();
    // The old placeholder is gone; the read or its reason is shown.
    await expect(brief).not.toContainText('Not scheduled yet');

    if (EXPECT_STRUCTURE) {
      await expect(structure).toHaveAttribute('data-status', 'read');
      await expect(structure.getByTestId('intel-brief-structure-bull')).toHaveAttribute('data-status', 'ok');
      await brief.getByTestId('intel-brief-chart').click();
      await expect(page.getByTestId('intel-chart-workspace')).toContainText('Chart workspace · NIFTY');
      await page.getByTestId('intel-chart-workspace').screenshot({ path: 'test-results/sidebar-05-index-chart.png' });

      await page.getByTestId('intel-tile-SENSEX').click();
      await expect(brief).toContainText('SENSEX');
      await expect(structure).toHaveAttribute('data-status', 'read');
    }

    // MCX: said plainly, not drawn.
    await page.getByTestId('intel-tile-GOLD').click();
    await expect(brief.getByTestId('intel-brief-structure')).toHaveAttribute('data-status', 'not_scanned_market');

    await page.getByTestId('intel-tile-NIFTY').click();
    await brief.screenshot({ path: 'test-results/sidebar-04-brief.png' });
    await ctx.close();
  });
});
