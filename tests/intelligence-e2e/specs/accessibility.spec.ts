import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, registerAndVerify } from './helpers';

/**
 * Every page of a RUNNING isolated stack for people who use a keyboard, a screen reader, strong contrast or no motion.
 * axe reads the page as it stands in the browser, with its real colours, in all three themes.
 */
const AXE = createRequire(resolve(__dirname, '../../../package.json')).resolve('axe-core/axe.min.js');
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OPERATOR = process.env.E2E_OPERATOR_EMAIL ?? '';
const PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';

const OUTSIDE = ['/', '/login', '/signup', '/reset', '/signed-out', '/legal/terms'];
const INSIDE = [
  '/dashboard', '/markets', '/trade', '/portfolio', '/intelligence', '/intelligence?view=institutional', ...['money', 'clock', 'opening', 'now', 'tide', 'calm'].map((part) => `/intelligence?view=motion&part=${part}`), '/intelligence/plans', '/research', '/news', '/calendar', '/learning', '/learning/library',
  '/learning/strategies', '/learning/progress', '/backtesting', '/community', '/discipline', '/notifications', '/checkout', '/profile', '/settings', '/settings/about',
  '/settings/account', '/settings/appearance', '/settings/help', '/settings/how-to-use', '/settings/integrations', '/settings/legal', '/settings/notifications',
  '/settings/preferences', '/settings/privacy', '/settings/trading',
];
const CONSOLE = ['/login', '/', '/people', '/people/roles', '/intelligence-access', '/billing', '/messages', '/email-templates', '/execution', '/paper-book', '/orders', '/agent-trades', '/notebook', '/intelligence-ops', '/intelligence-chart', '/ai', '/lab', '/cognition', '/learning-platform', '/system', '/price-display', '/audit', '/knowledge', '/rules'];

/** Faults that stop somebody: what axe calls serious or critical. */
async function faults(page: Page, where: string): Promise<string[]> {
  await page.addScriptTag({ path: AXE }).catch(async () => { await page.evaluate(await (await import('node:fs/promises')).readFile(AXE, 'utf8')); });
  const found: string[] = [];
  for (const theme of ['dark', 'light', 'high-contrast']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await page.waitForTimeout(250);
    const list = await page.evaluate(async () => {
      const { violations } = await (window as unknown as { axe: { run: (n: Document, o: object) => Promise<{ violations: Array<{ id: string; impact: string; nodes: Array<{ html: string; failureSummary: string }> }> }> } }).axe.run(document, { resultTypes: ['violations'] });
      return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').flatMap((v) => v.nodes
        // A picture of a stock on the stage: its name begins with the symbol, which is what a person says to open it.
        .filter((n) => !(v.id === 'label-content-name-mismatch' && n.html.includes('data-testid="stage-')))
        .slice(0, 3).map((n) => `${v.id} (${v.nodes.length}): ${n.html.replace(/ class="[^"]*"/g, '').slice(0, 130)} ${v.id === 'color-contrast' ? (/contrast of [\d.]+/.exec(n.failureSummary)?.[0] ?? '') : ''}`));
    });
    found.push(...list.map((l) => `${where} ${theme}: ${l}`));
  }
  return found;
}
async function sweep(page: Page, base: string, paths: string[]): Promise<string[]> {
  const all: string[] = [];
  for (const path of paths) {
    await page.goto(base + path);
    await page.locator('h1, main').first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(900);
    all.push(...(await faults(page, path)));
  }
  return all;
}

test.describe('no serious fault in dark, light and high contrast', () => {
  test.use({ reducedMotion: 'reduce' });

  // The page before buying is a different page on the same address, and only somebody without a pass sees it.
  test('Intelligence before buying', async ({ page }) => {
    test.setTimeout(120_000);
    await registerAndVerify(page, newPerson('a11y-offer'));
    await page.goto('/intelligence');
    await expect(page.getByTestId('intel-locked')).toHaveAttribute('data-reason', 'no_sentinel', { timeout: 30_000 });
    expect(await faults(page, '/intelligence before buying')).toEqual([]);
  });

  test('the public pages and all pages of a customer', async ({ page, baseURL }) => {
    test.setTimeout(600_000);
    const found = await sweep(page, baseURL!, OUTSIDE);
    await registerAndVerify(page, newPerson('access'));
    const token = await accessToken(page);
    await grantIntelligence(page.request, token);
    await page.request.put(`${API}/discipline/rules`, { headers: { Authorization: `Bearer ${token}` }, data: { maxMinutes: 1440, maxTrades: 50, maxLoss: 500_000 } });
    found.push(...(await sweep(page, baseURL!, INSIDE)));
    expect(found).toEqual([]);
  });

  test('the console', async ({ page }) => {
    test.skip(!OPERATOR || !PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');
    test.setTimeout(600_000);
    const found = await sweep(page, ADMIN, ['/login']);
    await page.getByLabel('Email address').fill(OPERATOR);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('navigation', { name: 'Main', exact: true })).toBeVisible({ timeout: 30_000 });
    found.push(...(await sweep(page, ADMIN, CONSOLE.slice(1))));
    expect(found).toEqual([]);
  });
});

test('by keyboard: every page can be walked through, what has the focus is seen, and nothing holds it', async ({ page, baseURL }) => {
  test.setTimeout(600_000);
  await registerAndVerify(page, newPerson('keys'));
  await page.request.put(`${API}/discipline/rules`, { headers: { Authorization: `Bearer ${await accessToken(page)}` }, data: { maxMinutes: 1440, maxTrades: 50, maxLoss: 500_000 } });
  const wrong: string[] = [];
  for (const path of INSIDE) {
    await page.goto(baseURL! + path);
    await page.locator('h1, main').first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(700);
    const seen = new Set<string>();
    let same = 0; let last = '';
    for (let i = 0; i < 45; i++) {
      await page.keyboard.press('Tab');
      const at = await page.evaluate(() => {
        const e = document.activeElement as HTMLElement | null;
        if (!e || e === document.body) return null;
        const shown = (n: Element | null): boolean => { if (!n) return false; const s = getComputedStyle(n); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; };
        const r = e.getBoundingClientRect();
        const all = Array.from(document.querySelectorAll('*'));
        return { id: `${all.indexOf(e)}`, name: `${e.tagName} ${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40)}`, ring: shown(e) || shown(e.parentElement) || shown(e.nextElementSibling), size: r.width * r.height };
      });
      if (!at) { last = ''; continue; }
      same = at.id === last ? same + 1 : 0;
      last = at.id;
      if (same >= 3) { wrong.push(`${path}: ${at.name} holds the focus`); break; }
      if (!seen.has(at.id) && !at.ring) wrong.push(`${path}: ${at.name} has the focus and does not show it`);
      seen.add(at.id);
    }
    if (seen.size < 8) wrong.push(`${path}: only ${seen.size} things can be reached`);
  }
  expect([...new Set(wrong)]).toEqual([]);
});

test('without motion: nothing goes on moving for a person who asked for that', async ({ browser, baseURL }) => {
  test.setTimeout(300_000);
  const page = await (await browser.newContext({ reducedMotion: 'reduce', baseURL })).newPage();
  await registerAndVerify(page, newPerson('still'));
  await grantIntelligence(page.request, await accessToken(page));
  const moving: string[] = [];
  for (const path of ['/', ...INSIDE]) {
    // The browser on GitHub forgets the wish in the middle of a long run and does not take the same value twice. So it is
    // switched off and on, and the page is judged only once the browser itself says that it asks for no motion.
    await expect(async () => {
      await page.emulateMedia({ reducedMotion: null });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(baseURL! + path);
      expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), `${path}: the browser asks for no motion`).toBe(true);
    }).toPass({ timeout: 60_000 });
    await page.waitForTimeout(1200);
    moving.push(...(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect && (a.effect.getComputedTiming().iterations === Infinity || Number(a.effect.getComputedTiming().activeDuration) > 1000)).map((a) => `${(a as CSSAnimation).animationName ?? 'animation'} on ${((a.effect as KeyframeEffect).target as Element | null)?.outerHTML.slice(0, 100)}`))).map((m) => `${path}: ${m}`));
  }
  expect([...new Set(moving)]).toEqual([]);
});
