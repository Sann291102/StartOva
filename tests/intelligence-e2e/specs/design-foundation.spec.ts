import { expect, test, type Page } from '@playwright/test';
import { newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The base every new screen stands on, against a RUNNING stack:
 *   - a page without a chart loads no chart engine and stays under its script budget;
 *   - a chart still draws, and its frame has its height before the engine arrives;
 *   - Tara's panel comes when she is opened, and closing her keeps the conversation;
 *   - the shared windows keep the focus inside and give it back. The bench for that
 *     exists only on a development server; elsewhere that test is skipped.
 */
const SCRIPT_BUDGET_KB = 450;

async function scripts(page: Page) {
  return page.evaluate(async () => {
    const list = performance.getEntriesByType('resource').filter((r) => r.name.startsWith(location.origin) && /\.js(\?|$)/.test(r.name)) as PerformanceResourceTiming[];
    const engine: string[] = [];
    for (const s of list) if ((await (await fetch(s.name)).text()).includes('data-chart-engine')) engine.push(s.name);
    return { kb: Math.round(list.reduce((a, s) => a + s.encodedBodySize, 0) / 1024), engine };
  });
}

test('chart and Tara are loaded when they are needed, and work', async ({ page }) => {
  test.setTimeout(90_000);
  await registerAndVerify(page, newPerson('design'));
  await page.goto('/news');
  await passDisciplineGate(page);
  await page.goto('/news');
  await page.waitForTimeout(2_500); // prices keep streaming, so the network is never idle
  const production = (await page.request.get('/dev/parts')).status() === 404;
  const text = await scripts(page);
  // Said on a pass too: how much room is left is known before it is used up.
  console.log(`script of a page without a chart: ${text.kb} KB of ${SCRIPT_BUDGET_KB}`);
  expect(text.engine).toEqual([]);
  if (production) expect(text.kb, 'script of a page without a chart, in KB').toBeLessThan(SCRIPT_BUDGET_KB);

  const tara = page.getByRole('dialog', { name: /assistant$/ });
  await page.getByRole('button', { name: 'Ask Tara' }).last().click();
  await expect(tara).toBeVisible();
  const box = tara.getByRole('textbox');
  await box.fill('What can you do');
  await box.press('Enter');
  await expect(tara.getByText('What can you do').first()).toBeVisible();
  const said = await tara.locator('p').count();
  await page.keyboard.press('Escape');
  await expect(tara).toBeHidden();
  await page.getByRole('button', { name: 'Ask Tara' }).last().click();
  await expect(tara).toBeVisible();
  expect(await tara.locator('p').count()).toBeGreaterThanOrEqual(said);

  await page.goto('/trade?symbol=TESTONE');
  await expect(page.locator('[data-chart-frame]').first()).toBeVisible();
  const before = await page.locator('[data-chart-frame]').first().boundingBox();
  await expect(page.locator('[data-chart-engine="vela"] canvas').first()).toBeVisible({ timeout: 30_000 });
  const after = await page.locator('[data-chart-frame]').first().boundingBox();
  expect(after!.height).toBeGreaterThan(100);
  expect(before!.height).toBeGreaterThan(100);
  expect((await scripts(page)).engine.length).toBeGreaterThan(0);
});

test('shared windows and the stock preview by keyboard', async ({ page }) => {
  test.setTimeout(60_000);
  const bench = await page.goto('/dev/parts?board=Dialogs');
  test.skip(bench?.status() === 404 || !page.url().includes('/dev/parts'), 'the bench is not part of a production build');

  const opener = page.getByRole('button', { name: 'Past the limit' });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Go past your own limit?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Place order 11' })).toBeDisabled();
  await dialog.getByLabel('Why?').fill('Testing');
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('dialog'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  await opener.click();
  await dialog.getByLabel('Why?').fill('Testing');
  await dialog.getByRole('button', { name: 'Place order 11' }).click();
  await expect(page.locator('header')).toContainText('Testing');

  const calls: string[] = [];
  page.on('request', (r) => { if (/\/(api|feed)\//.test(r.url())) calls.push(r.url()); });
  await page.getByRole('button', { name: 'BANK04' }).hover();
  const preview = page.getByRole('dialog', { name: 'BANK04, preview' });
  await expect(preview).toContainText('2,413.08');
  await page.mouse.move(0, 0);
  await expect(preview).toBeHidden();
  expect(calls).toEqual([]);
});
