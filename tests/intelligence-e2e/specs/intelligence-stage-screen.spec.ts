import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Market stage, phase 3: the first screen of /intelligence. Every stock the
 * API ranks must be reachable by keyboard, by mouse and by search, and the
 * filters must keep exactly the stocks the API's own fields say they should.
 * Needs a finished scan. Run it with the market closed: ranks move while it is open.
 */
type Setup = { state: string } | null;
type Stock = { symbol: string; changePct: number; sector: string | null; previousClose: number; ltp: number; setup: { bull: Setup; bear: Setup } };

const pct = (s: Stock) => (s.ltp - s.previousClose) / s.previousClose;
const bySymbol = (a: Stock, b: Stock) => (a.symbol < b.symbol ? -1 : 1);

// Each test has its own account and none depends on another, so they can run side by side.
test.describe.configure({ mode: 'parallel' });

async function open(page: Page, path = '/intelligence') {
  await page.goto(path);
  await passDisciplineGate(page);
  await expect(page.getByTestId('stage-row').first()).toBeAttached({ timeout: 60_000 });
}

/** "1–11 of 47" as numbers. */
async function ranks(page: Page, side: 'bull' | 'bear') {
  const m = /(\d+)–(\d+) of (\d+)/.exec(await page.getByTestId(`stage-pager-${side}`).innerText())!;
  return { from: +m[1], to: +m[2], of: +m[3] };
}

/** A new subscriber on the open stage, with the API's own answer to compare it against. */
async function start(page: Page, request: APIRequestContext, tag: string) {
  await registerAndVerify(page, newPerson(tag));
  const token = await accessToken(page);
  await grantIntelligence(request, token);
  const res = await (await request.get(`${API}/workstation/stage`, { headers: { Authorization: `Bearer ${token}` } })).json();
  expect(res.status).toBe('ok');
  test.skip(res.marketOpen, 'Ranks move while the market is open.');
  const stocks = res.stocks as Stock[];
  const bull = stocks.filter((s) => pct(s) > 0).sort((a, b) => pct(b) - pct(a) || bySymbol(a, b));
  const bear = stocks.filter((s) => pct(s) < 0).sort((a, b) => pct(a) - pct(b) || bySymbol(a, b));
  const flat = stocks.filter((s) => pct(s) === 0).sort(bySymbol);
  await open(page);
  const stage = page.getByTestId('market-stage');
  await page.waitForTimeout(4_500); // the opening replay
  const box = (await stage.boundingBox())!;
  return { stocks, bull, bear, flat, stage, box };
}

test('the keyboard reaches every ranked stock', async ({ page, request }) => {
  const { stocks, bull, bear, flat, stage } = await start(page, request, 'stage-keys');
  await page.screenshot({ path: test.info().outputPath('stage.png') });
  await expect(page.getByTestId('intel-board-bull')).toHaveCount(0);
  await expect(page.getByTestId('intel-live-last')).toHaveText(/Last update \d\d:\d\d:\d\d IST/);
  await expect(page.getByTestId('intel-live-last')).toBeVisible();
  await expect(page.getByTestId('intel-paper-mode')).toContainText('no live broker orders');

  // Keyboard: strongest to weakest, one press each, nobody skipped.
  await stage.focus();
  const hot = page.locator('#stage-hot');
  // The page notes what is announced after each real key press; asking it 200 times over is slow.
  await page.evaluate(() => {
    const w = window as unknown as { walked: string[] };
    w.walked = [];
    window.addEventListener('keyup', () => w.walked.push(document.querySelector('#stage-hot')?.textContent?.trim() ?? ''));
  });
  for (let i = 0; i < stocks.length; i++) await page.keyboard.press('ArrowDown');
  const walked = await page.evaluate(() => (window as unknown as { walked: string[] }).walked);
  expect(walked).toEqual([...bull, ...flat, ...[...bear].reverse()].map((s) => s.symbol));
  await page.keyboard.press('Home');
  await expect(hot).toHaveText(walked[0]);
  await page.keyboard.press('End');
  await expect(hot).toHaveText(walked[walked.length - 1]);
});

test('the mouse reaches every ranked stock, by button and by wheel', async ({ page, request }) => {
  const { stocks, bull, bear, stage, box } = await start(page, request, 'stage-mouse');
  // Mouse: the buttons and the wheel both take each side from its first rank to its last.
  for (const [side, list] of [['bull', bull], ['bear', bear]] as const) {
    const pager = page.getByTestId(`stage-pager-${side}`);
    const stronger = pager.getByRole('button', { name: /stronger/ });
    const weaker = pager.getByRole('button', { name: /weaker/ });
    while (await stronger.isEnabled()) await stronger.click();
    let at = await ranks(page, side);
    expect(at).toMatchObject({ from: 1, of: list.length });
    while (await weaker.isEnabled()) {
      await weaker.click();
      const next = await ranks(page, side);
      expect(next.from, 'pages overlap, so no rank falls between them').toBeLessThanOrEqual(at.to + 1);
      at = next;
    }
    expect(at.to).toBe(list.length);
    while (await stronger.isEnabled()) await stronger.click();
  }
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8);
  await page.mouse.wheel(0, 200);
  await expect.poll(async () => (await ranks(page, 'bear')).from).toBeGreaterThan(1);
  await page.mouse.wheel(0, 50 * stocks.length);
  await expect.poll(async () => (await ranks(page, 'bear')).to).toBe(bear.length);
  // At the last rank the wheel moves the page on instead of trapping the reader.
  await page.mouse.wheel(0, 400);
  await expect.poll(async () => (await stage.boundingBox())!.y).toBeLessThan(box.y);
  await page.getByTestId('intel-back-to-stage').click();
  await expect.poll(async () => Math.round((await stage.boundingBox())!.y)).toBe(Math.round(box.y));
});

test('search finds any stock and opens its record', async ({ page, request }) => {
  const { stocks, flat } = await start(page, request, 'stage-search');
  // Search finds any stock, the unchanged ones included, and Enter opens its record.
  const search = page.getByTestId('stage-search');
  for (const s of [...stocks.filter((_, i) => i % 23 === 0), ...flat]) {
    await search.fill(s.symbol);
    await search.press('Enter');
    await expect(page.getByTestId('intel-record-title')).toHaveText(s.symbol);
    await expect(page.getByTestId('intel-evidence-title')).toContainText(s.symbol);
  }
  await page.getByTestId('intel-back-to-stage').click();
  await search.fill('ZZZZ');
  await expect(page.getByTestId('stage-match-count')).toHaveText(`0 of ${stocks.length}`);
  await page.getByTestId('stage-clear').click();
  await expect(page.getByTestId('stage-match-count')).toHaveCount(0);
});

test('filters, cards and the list keep exactly the right stocks', async ({ page, request }) => {
  const { stocks, bull, box } = await start(page, request, 'stage-filter');
  // Sector, side and setup, alone and together.
  const count = page.getByTestId('stage-match-count');
  const sector = stocks.find((s) => s.sector)?.sector;
  if (sector) {
    const inSector = stocks.filter((s) => s.sector === sector);
    await page.getByTestId('stage-sector').selectOption(sector);
    await expect(count).toHaveText(`${inSector.length} of ${stocks.length}`);
    await page.getByRole('button', { name: 'Bearish', exact: true }).click();
    await expect(count).toHaveText(`${inSector.filter((s) => pct(s) < 0).length} of ${stocks.length}`);
    await expect(page.getByTestId('stage-pager-bull')).toHaveCount(0);
    await page.getByTestId('stage-clear').click();
  }
  const setupOf = (s: Stock) => (pct(s) > 0 ? s.setup.bull : pct(s) < 0 ? s.setup.bear : null)?.state;
  const setup = stocks.map(setupOf).find(Boolean);
  if (setup) {
    await page.getByTestId('stage-setup').selectOption(setup);
    await expect(count).toHaveText(`${stocks.filter((s) => setupOf(s) === setup).length} of ${stocks.length}`);
    await page.getByTestId('stage-clear').click();
  }
  await expect(count).toHaveCount(0);

  // The top right card is the strongest stock, and a click opens it.
  await page.mouse.click(box.x + box.width * 0.9, box.y + 40);
  await expect(page.getByTestId('intel-record-title')).toHaveText(bull[0].symbol);
  await page.getByTestId('intel-back-to-stage').click();

  // The list: every stock once, sorted as asked, opened by name.
  await page.getByRole('button', { name: 'List', exact: true }).click();
  const rows = page.getByTestId('stage-list-row');
  await expect(rows).toHaveCount(stocks.length);
  await expect(page.getByRole('columnheader', { name: 'Checks held' })).toHaveAttribute('title', /not a probability/);
  const shown = () => rows.evaluateAll((all) => all.map((r) => r.getAttribute('data-symbol')));
  expect((await shown())[0]).toBe(bull[0].symbol);
  await page.getByRole('columnheader', { name: 'Stock' }).getByRole('button').click();
  await expect.poll(async () => (await shown()).slice(0, 5)).toEqual(stocks.map((s) => s.symbol).sort().slice(0, 5));
  await rows.first().getByRole('button').click();
  await expect(page.getByTestId('intel-record-title')).toHaveText(stocks.map((s) => s.symbol).sort()[0]);
});

test('a linked stock opens at its record, a narrow window opens the list, and less motion means no replay', async ({ page, request }) => {
  await registerAndVerify(page, newPerson('stage-link'));
  await grantIntelligence(request, await accessToken(page));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '/intelligence?symbol=TCS');
  await expect(page.getByTestId('intel-record-title')).toHaveText('TCS');
  await expect(page.getByTestId('intel-record-title')).toBeInViewport();
  await page.setViewportSize({ width: 420, height: 860 });
  await page.goto('/intelligence');
  await expect(page.getByTestId('intel-stage')).toHaveAttribute('data-view', 'list', { timeout: 30_000 });
  await expect(page.getByTestId('stage-list-row').first()).toBeAttached();
  await expect(page.getByRole('button', { name: 'Stage', exact: true })).toHaveCount(0);
});
