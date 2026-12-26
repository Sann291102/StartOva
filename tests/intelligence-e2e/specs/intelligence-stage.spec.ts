import { expect, test, type Locator, type Page } from '@playwright/test';
import { bannedWording } from '../../../services/api/src/workstation/evidence-record';
import { API, accessToken, grantIntelligence, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The Intelligence page of the design (boards "Intelligence", "-List", "-Focus" and
 * "Phone-Intelligence"), against a RUNNING isolated stack. Nothing is stubbed. The
 * prices come from the stack's own feed; with tests/intelligence-e2e/test-feed.mjs
 * they are TEST DATA. Without scanned candles the stage shows prices only, and says so.
 */
interface Stock { symbol: string; ltp: number; changePct: number; sector: string | null; history: { status: string } }

async function subscriber(page: Page, tag: string) {
  const person = newPerson(tag);
  await registerAndVerify(page, person);
  const token = await accessToken(page);
  await grantIntelligence(page.request, token);
  return token;
}
const stageOf = async (page: Page, token: string) => {
  const res = await page.request.get(`${API}/workstation/stage`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { status: string; stocks: Stock[] };
  expect(body.status, 'the feed of this stack must have prices').toBe('ok');
  return body.stocks;
};

test('the stage counts what the server sent, and every part of it leads to one stock', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1536, height: 900 });
  const token = await subscriber(page, 'stage');
  const stocks = await stageOf(page, token);
  const up = stocks.filter((s) => s.changePct > 0).length;
  const down = stocks.filter((s) => s.changePct < 0).length;

  await page.goto('/intelligence');
  await passDisciplineGate(page);
  const stage = page.getByTestId('intel-stage');
  await expect(stage).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'StartOva Intelligence' })).toHaveCount(1);
  // The prices of a live market move on; those of the test feed never do.
  const time = page.getByRole('slider', { name: 'Time of day' });
  await expect(time).toHaveAttribute('aria-valuetext', new RegExp(`${up} up, ${down} down`));

  await test.step('the strongest stock leads the panels, and a press opens its record', async () => {
    const best = [...stocks].filter((s) => s.changePct > 0).sort((a, b) => b.changePct - a.changePct || (a.symbol < b.symbol ? -1 : 1))[0];
    if (!best) return;
    const card = stage.locator(`a[data-symbol="${best.symbol}"]`);
    await expect(card).toHaveAttribute('aria-label', new RegExp(`${best.symbol}, .*1st of ${stocks.length}`));
    await card.hover();
    await expect(page.getByTestId('stage-lit')).toHaveAttribute('data-symbol', best.symbol);
    await card.press('Enter');
    await expect(page).toHaveURL(new RegExp(`symbol=${best.symbol}`));
    await expect(page.getByTestId('intel-focus')).toHaveAttribute('data-symbol', best.symbol);
    await expect(page.getByRole('heading', { level: 1, name: best.symbol, exact: true })).toBeFocused();
    await page.goBack();
    await expect(stage).toBeVisible();
  });

  await test.step('a filter stands in the address, survives a reload, and is cleared by one press', async () => {
    const sector = stocks.find((s) => s.sector)?.sector;
    if (sector) {
      const of = stocks.filter((s) => s.sector === sector && s.changePct > 0).length;
      await page.getByLabel('Sector').selectOption(sector);
      await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Bullish' }).click();
      await expect(page.getByTestId('stage-headline')).toHaveText(new RegExp(`^${of} stocks? match`));
      await page.reload();
      await expect(page.getByTestId('stage-headline')).toHaveText(new RegExp(`^${of} stocks? match`), { timeout: 60_000 });
      await page.getByRole('button', { name: 'Clear filters' }).click();
      await expect(page).toHaveURL(/\/intelligence$/);
    }
    await page.getByRole('searchbox', { name: /^Search \d+ stocks$/ }).fill(stocks[0].symbol);
    await expect(page).toHaveURL(new RegExp(`q=${stocks[0].symbol}`));
    await expect(page.getByTestId('stage-lit')).toHaveAttribute('data-symbol', stocks[0].symbol);
    await page.getByRole('button', { name: 'Clear filters' }).click();
  });

  await test.step('the guide opens and closes, the dark stage is remembered, full screen ends with Escape', async () => {
    await page.getByRole('button', { name: 'How to read this' }).click();
    await expect(page.getByRole('region', { name: 'How to read this' })).toContainText('It is not a grade');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('region', { name: 'How to read this' })).toHaveCount(0);
    await page.getByTestId('stage-shade').click();
    await page.reload();
    await expect(page.getByTestId('intel-screen')).toHaveAttribute('data-stage', 'dark');
    await page.getByTestId('stage-shade').click();
    await page.getByRole('button', { name: 'Full screen' }).click();
    await expect(page.getByRole('button', { name: 'Leave full screen' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
  });

  await test.step('the day can be walked with the keys', async () => {
    if (!stocks.some((s) => s.history.status === 'ok')) {
      await expect(page.getByTestId('intel-history-missing')).toBeVisible();
      return;
    }
    await time.press('Home');
    await expect(stage).toHaveAttribute('data-at', '09:20');
    await page.getByRole('button', { name: /^1\. The start/ }).click();
    await expect(page.getByTestId('stage-headline')).toHaveText('Every line starts at yesterday’s close');
    await page.getByRole('button', { name: /Your turn$/ }).click();
  });

  await test.step('the list has the same stocks, sorts, and opens one', async () => {
    await page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'List' }).click();
    const list = page.getByTestId('intel-list');
    await expect(list).toContainText(`All ${stocks.length} stocks`);
    await expect(list).toContainText(new RegExp(`${up} (are|finished) above yesterday’s close`));
    await list.getByRole('button', { name: /^Stock/ }).click();
    const first = [...stocks].map((s) => s.symbol).sort((a, b) => a.localeCompare(b));
    await expect.poll(async () => [first[0], first[first.length - 1]].includes((await list.getByTestId('stage-list-row').first().textContent()) ?? '')).toBe(true);
    const symbol = (await list.getByTestId('stage-list-row').first().textContent())!;
    await list.getByTestId('stage-list-row').first().click();
    await expect(page.getByTestId('intel-focus')).toHaveAttribute('data-symbol', symbol);
    // The rest of the row does the same as the name.
    await page.goBack();
    const row = list.getByRole('row').nth(1);
    const there = (await row.getByTestId('stage-list-row').textContent())!;
    await row.getByRole('cell').nth(4).click();
    await expect(page.getByTestId('intel-focus')).toHaveAttribute('data-symbol', there);
  });
});

/** How well the words of a button stand out from its ground, as WCAG counts it. 4.5 is the least for small text. */
const contrast = (button: Locator) => button.evaluate((el) => {
  const light = (colour: string) => {
    const [r, g, b] = colour.match(/[\d.]+/g)!.slice(0, 3).map((c) => { const v = Number(c) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const { color, backgroundColor } = getComputedStyle(el);
  const [low, high] = [light(color), light(backgroundColor)].sort((a, b) => a - b) as [number, number];
  return (high + 0.05) / (low + 0.05);
});

test('a chosen button can be read with the pointer on it, on the light and on the dark stage', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 900 });
  await subscriber(page, 'stagehover');
  await page.goto('/intelligence');
  await passDisciplineGate(page);
  await expect(page.getByTestId('intel-stage')).toBeVisible({ timeout: 60_000 });
  // The second step where the day has one; a day without candles has only "Your turn".
  const second = page.getByRole('button', { name: /^2\. / });
  if (await second.count()) await second.click();
  await page.getByRole('button', { name: 'Show every line' }).click();

  for (const shade of ['light', 'dark']) {
    if (shade === 'dark') await page.getByTestId('stage-shade').click();
    await expect(page.getByTestId('intel-screen')).toHaveAttribute('data-stage', shade);
    await page.getByRole('button', { name: 'How to read this' }).click();
    const chosen: Array<[string, Locator]> = [
      ['step', page.locator('button[aria-current="step"]')],
      ['pressed', page.getByRole('button', { name: 'Show every line' })],
      ['opened', page.getByRole('button', { name: 'Close the guide' }).and(page.locator('[aria-expanded="true"]'))],
      ['view', page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'Stage' })],
    ];
    for (const [what, button] of chosen) {
      await button.hover();
      // The ground changes over a moment; before that every button would pass.
      await page.waitForTimeout(500);
      expect.soft(await contrast(button), `${what}, ${shade}`).toBeGreaterThan(4.5);
    }
    await page.keyboard.press('Escape');
  }
});

test('one stock: what the server recorded in plain words, pinned to my watch; on a phone too', async ({ page }) => {
  test.setTimeout(240_000);
  await new Promise((r) => setTimeout(r, 15_000)); // signup is throttled on this API
  const token = await subscriber(page, 'focus');
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const stocks = await stageOf(page, token);
  const stock = stocks.find((s) => s.history.status === 'ok' && s.changePct !== 0) ?? stocks[0];
  const ev = await (await page.request.get(`${API}/workstation/evidence/${encodeURIComponent(stock.symbol)}`, auth)).json();

  await page.goto(`/intelligence?symbol=${encodeURIComponent(stock.symbol)}`);
  await passDisciplineGate(page);
  const focus = page.getByTestId('intel-focus');
  await expect(focus).toBeVisible({ timeout: 60_000 });
  const checks = focus.getByTestId('intel-checks');
  await expect(checks).toBeVisible();
  const side = (await focus.getAttribute('data-side')) as 'bull' | 'bear';
  const record = ev.sides[side];
  await expect(checks).toHaveAttribute('data-status', record.status);
  if (record.status !== 'none') {
    await expect(checks).toHaveAttribute('data-state', record.state);
    await expect(checks).toContainText(`${record.tally.pass} of ${record.tally.assessed} checks hold`);
    await expect(checks.getByTestId('intel-check')).toHaveCount(10);
    for (const c of record.checks as { key: string; result: string }[]) await expect(checks.locator(`[data-key="${c.key}"]`)).toHaveAttribute('data-result', c.result);
  }
  // Facts about the past, never a place or a time to trade.
  expect(bannedWording(await checks.innerText())).toEqual([]);

  if (stock.history.status === 'ok') {
    await expect(focus.getByTestId('focus-chart')).toBeVisible();
    await page.getByRole('slider', { name: 'Time of day' }).press('Home');
    await expect(focus.getByTestId('focus-candle')).toContainText('09:20');
  }

  await page.getByRole('button', { name: 'Pin to my watch' }).click();
  await expect(page.getByRole('button', { name: 'Take off my watch' })).toBeVisible();
  await expect(page.getByTestId('intel-pins').getByRole('button', { name: stock.symbol, exact: true })).toBeVisible();
  await page.goto('/intelligence?view=agents');
  await page.getByTestId('intel-watch').getByRole('button', { name: stock.symbol, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`symbol=${stock.symbol}`));
  await expect(page.getByRole('link', { name: 'Open in Trade' })).toHaveAttribute('href', `/trade?symbol=${stock.symbol}`);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/intelligence');
  await expect(page.getByTestId('intel-stage')).toBeVisible({ timeout: 60_000 });
  for (const path of ['/intelligence', `/intelligence?symbol=${stock.symbol}`, '/intelligence?view=list', '/intelligence?view=agents']) {
    await page.goto(path);
    await expect(page.getByTestId('intel-screen')).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), { message: path }).toBeLessThanOrEqual(0);
  }
  await page.goto('/intelligence');
  await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Bearish' }).click();
  await page.getByTestId('intel-stage').getByRole('listitem').first().getByRole('button').click();
  await expect(page.getByTestId('intel-focus')).toBeVisible();
});
