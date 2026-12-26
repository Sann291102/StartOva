import { expect, test, type Locator, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, registerAndVerify } from './helpers';

/**
 * The sector blocks of the stage, its time strip, and the chart that opens beside a stock
 * under a resting mouse, on a RUNNING isolated stack with the TEST DATA prices of
 * `test-feed.mjs`. For a footprint in that chart the API needs the footprint demo
 * (FOOTPRINT_FEED_URL) and the feed has to trade the same:
 *
 *   npm run footprint:demo -w @startova/market-data-service -- 4611 connected closed
 *   TEST_DAY=<its day> TEST_FOOTPRINT=http://127.0.0.1:4611 node test-feed.mjs 4640 many closed
 *
 * Without them the chart shows normal candles and says that nothing was recorded.
 */
interface Stock { symbol: string; changePct: number; sector: string | null; history: { status: string } }
type Box = { x: number; y: number; width: number; height: number };
type Bar = { time: number; rows: [number, number, number][] };

const blocks = (page: Page) => page.getByTestId('stage-sector');
/** The stocks that have a panel: with the small feed two cards, with `many` cards and tiles. */
const panels = (page: Page) => page.locator('a[data-symbol]');
const peek = (page: Page) => page.getByTestId('stage-peek');
const candle = (page: Page) => page.getByTestId('stage-peek-candle');
const lit = (page: Page) => page.getByTestId('stage-lit');
const boxOf = async (l: Locator): Promise<Box> => (await l.boundingBox())!;
const count = (list: Stock[]) => ({ up: list.filter((s) => s.changePct > 0).length, down: list.filter((s) => s.changePct < 0).length, of: list.length });
const shownBlocks = (page: Page) => blocks(page).evaluateAll((all) => all.map((b) => { const d = (b as SVGGElement).dataset; return { name: d.name!, up: Number(d.up), down: Number(d.down), of: Number(d.of) }; }));

async function enter(page: Page, tag: string, path = '/intelligence') {
  await page.setViewportSize({ width: 1536, height: 864 });
  await registerAndVerify(page, newPerson(tag));
  const token = await accessToken(page);
  const headers = { Authorization: `Bearer ${token}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 390, maxTrades: 20, maxLoss: 500_000 } })).status()).toBe(200);
  await grantIntelligence(page.request, token);
  await page.goto(path);
  await expect(page.getByTestId('stage-lines')).toBeVisible({ timeout: 60_000 });
  const { stocks } = (await (await page.request.get(`${API}/workstation/stage`, { headers })).json()) as { stocks: Stock[] };
  return { headers, stocks };
}

/** The NSE stocks this server records the footprint of; none where it records nothing. */
async function recordedStocks(page: Page, headers: Record<string, string>): Promise<string[]> {
  const { available } = (await (await page.request.get(`${API}/footprint/access`, { headers })).json()) as { available: boolean };
  if (!available) return [];
  const { instruments } = (await (await page.request.get(`${API}/footprint/status`, { headers })).json()) as { instruments: Array<{ key: string }> };
  return instruments.filter((i) => i.key.startsWith('NSE:')).map((i) => i.key.slice(4));
}

test('every stock stands in the block of its sector, beside a taller graph', async ({ page }) => {
  const { stocks } = await enter(page, 'sectors');
  const shown = await shownBlocks(page);
  expect(shown.reduce((n, b) => n + b.of, 0)).toBe(stocks.length);
  const named = new Set(shown.map((b) => b.name));
  for (const b of shown) {
    const own = stocks.filter((s) => (b.name === 'Other' || b.name === 'All stocks' ? !s.sector || !named.has(s.sector) || s.sector === b.name : s.sector === b.name));
    expect({ up: b.up, down: b.down, of: b.of }, b.name).toEqual(count(own));
  }

  // The small chart of all moves is inside the graph; the clock and the count are over the bar.
  const [graph, steps, clock, bar, panel] = (await Promise.all([page.getByTestId('stage-lines'), page.getByTestId('stage-steps'), page.getByTestId('stage-clock'), page.getByTestId('stage-bar'), panels(page).last()].map(boxOf))) as [Box, Box, Box, Box, Box];
  expect(steps.x).toBeGreaterThanOrEqual(graph.x - 4);
  expect(steps.x + steps.width).toBeLessThan(graph.x + graph.width / 2);
  expect(steps.y).toBeGreaterThanOrEqual(graph.y);
  expect(steps.y + steps.height).toBeLessThan(graph.y + graph.height);
  expect(clock.y + clock.height).toBeLessThan(bar.y);
  expect(Math.abs(clock.x - bar.x)).toBeLessThan(4);
  expect(bar.x + bar.width).toBeLessThan(panel.x);
  await expect(page.getByTestId('stage-count')).toHaveText(`${count(stocks).up} up · ${count(stocks).down} down`);
});

test('pointing at a block lights the sector: its panels stay, the others step back', async ({ page }) => {
  const { stocks } = await enter(page, 'sectorlight');
  const shown = await shownBlocks(page);
  test.skip(shown.length < 3, 'this stack has not read its sectors yet');
  const block = blocks(page).nth(1);
  const { name, up, down, of } = shown[1]!;
  const at = await boxOf(block);
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 3 });
  await expect(page.getByTestId('stage-text')).toContainText(`${name} is lit: ${up} up and ${down} down of its ${of} stocks`);
  await expect(block).not.toHaveAttribute('data-faded', 'true');
  await expect(blocks(page).nth(0)).toHaveAttribute('data-faded', 'true');
  const sectorOf = new Map(stocks.map((s) => [s.symbol, s.sector]));
  for (const p of await panels(page).evaluateAll((all) => all.map((a) => ({ symbol: (a as SVGAElement).dataset.symbol!, opacity: (a as SVGAElement).style.opacity })))) {
    expect(p.opacity, p.symbol).toBe(sectorOf.get(p.symbol) === name ? '1' : '0.5');
  }
  // The stock at that place is still picked, and a press still opens it. No chart opens over a sector.
  const symbol = (await lit(page).getAttribute('data-symbol'))!;
  expect(sectorOf.get(symbol)).toBe(name);
  await page.waitForTimeout(900);
  await expect(peek(page)).toHaveCount(0);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page).toHaveURL(new RegExp(`(stock|symbol)=${symbol}`));
});

test('the time strip works in its new place: by mouse, by keys, and with the day that plays', async ({ page }) => {
  const { stocks } = await enter(page, 'strip');
  test.skip(!stocks.some((s) => s.history.status === 'ok'), 'this stack has no candles yet');
  const stage = page.getByTestId('intel-stage');
  const strip = page.getByRole('slider', { name: 'Time of day' });
  const [graph, box] = [await boxOf(page.getByTestId('stage-lines')), await boxOf(strip)];
  expect(box.y, 'under the graph').toBeGreaterThan(graph.y + graph.height);
  const newest = (await stage.getAttribute('data-at'))!;
  const standing = () => blocks(page).evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return [(b as SVGGElement).dataset.name, Math.round(r.y), Math.round(r.height)]; }));
  // The mark of a lit stock would count into the height of its block.
  await page.mouse.move(5, 5);
  const before = await standing();

  await page.mouse.move(box.x + box.width - 7, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  const dragged = (await stage.getAttribute('data-at'))!;
  expect(dragged).toMatch(/^\d\d:\d\d$/);
  expect(dragged).not.toBe(newest);
  await expect(page.getByTestId('stage-clock')).toHaveText(dragged);
  await expect(page.getByTestId('stage-headline')).toContainText(`At ${dragged}`);
  const counts = (await page.getByTestId('stage-count').textContent())!.match(/\d+/g)!.map(Number);
  await expect(strip).toHaveAttribute('aria-valuetext', `${dragged}, ${counts[0]} up, ${counts[1]} down`);
  const sums = (await shownBlocks(page)).reduce((n, b) => [n[0]! + b.up, n[1]! + b.down], [0, 0]);
  expect(sums, 'the blocks count the same moment').toEqual(counts);
  expect(await standing(), 'the blocks stand still').toEqual(before);

  await strip.press('ArrowLeft');
  expect(await stage.getAttribute('data-at')).not.toBe(dragged);
  await strip.press('Home');
  await expect(stage).toHaveAttribute('data-at', '09:20');
  await strip.press('End');
  await expect(stage).toHaveAttribute('data-at', newest);

  await page.getByRole('button', { name: 'Play the day' }).click();
  await expect.poll(() => stage.getAttribute('data-at'), { timeout: 15_000 }).not.toBe(newest);
  const early = await stage.getAttribute('data-at');
  await expect.poll(() => stage.getAttribute('data-at'), { timeout: 15_000 }).not.toBe(early);
});

test('a mouse that rests on a stock opens its chart, with the newest candle on the right', async ({ page }) => {
  const { headers, stocks } = await enter(page, 'peek');
  const recorded = await recordedStocks(page, headers);
  const names = await panels(page).evaluateAll((all) => all.map((a) => (a as SVGAElement).dataset.symbol!));
  const symbol = names.find((s) => !recorded.includes(s) && stocks.find((x) => x.symbol === s)?.history.status === 'ok')!;
  test.skip(!symbol || names.length < 2, 'this stack has no candles yet');
  const panel = page.locator(`a[data-symbol="${symbol}"]`);
  const box = await boxOf(panel);

  await test.step('a way across opens nothing, a rest does', async () => {
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.move(box.x + 40, box.y - 60, { steps: 4 });
    await page.mouse.move(5, 5);
    await page.waitForTimeout(700);
    await expect(peek(page)).toHaveCount(0);
    await panel.hover();
    await expect(peek(page)).toHaveAttribute('data-symbol', symbol);
    await expect(lit(page)).toHaveAttribute('data-symbol', symbol);
  });

  await test.step('it stands beside the stock, inside the picture, with the candle on its right', async () => {
    await expect(candle(page)).toBeVisible();
    const [card, right, bar, screen] = [await boxOf(peek(page)), await boxOf(candle(page)), await boxOf(page.getByTestId('stage-bar')), await boxOf(page.getByTestId('intel-stage'))];
    expect(card.y >= box.y + box.height || card.y + card.height <= box.y, 'it does not cover its stock').toBe(true);
    expect(card.x).toBeGreaterThan(bar.x + bar.width);
    expect(card.x + card.width).toBeLessThanOrEqual(screen.x + screen.width + 1);
    expect(card.y + card.height).toBeLessThanOrEqual(screen.y + screen.height);
    expect(right.x).toBeGreaterThan((await boxOf(page.getByTestId('stage-peek-plot'))).x + 200);
    // Not recorded: the plain numbers of the candle, and no made-up sides.
    await expect(page.getByTestId('stage-peek-plain')).toContainText('Close');
    await expect(candle(page)).toContainText(/no footprint/i);
    await expect(page.getByTestId('stage-peek-rows')).toHaveCount(0);
  });

  await test.step('the mouse can go into it, choose a candle and another length', async () => {
    await expect(peek(page)).toHaveAttribute('data-minutes', '15');
    const candles = Number(await peek(page).getAttribute('data-candles'));
    const plot = await boxOf(page.getByTestId('stage-peek-plot'));
    const newest = Number(await candle(page).getAttribute('data-time'));
    const first = { x: plot.x + plot.width * 0.02, y: plot.y + plot.height / 2 };
    await page.mouse.move(first.x, first.y, { steps: 5 });
    await page.waitForTimeout(700);
    await expect(peek(page), 'it stays under the mouse').toHaveAttribute('data-symbol', symbol);
    await page.mouse.click(first.x, first.y);
    await expect(candle(page)).toContainText('09:15 to 09:30');
    if (candles > 1) expect(Number(await candle(page).getAttribute('data-time'))).toBeLessThan(newest);
    await peek(page).getByRole('button', { name: '5m', exact: true }).click();
    await expect(peek(page)).toHaveAttribute('data-minutes', '5');
    expect(Number(await peek(page).getAttribute('data-candles'))).toBeGreaterThanOrEqual(candles);
    await page.getByRole('button', { name: 'Close this candle' }).click();
    await expect(candle(page)).toHaveCount(0);
    await expect(peek(page)).toBeVisible();
  });

  await test.step('Escape closes it, and it does not come back under the same mouse; leaving closes it too', async () => {
    await page.keyboard.press('Escape');
    await expect(peek(page)).toHaveCount(0);
    const beside = names.find((s) => s !== symbol)!;
    const other = page.locator(`a[data-symbol="${beside}"]`);
    await other.hover();
    await expect(peek(page)).toHaveAttribute('data-symbol', beside);
    await page.keyboard.press('Escape');
    const at = await boxOf(other);
    await page.mouse.move(at.x + 12, at.y + 12);
    await page.waitForTimeout(700);
    await expect(peek(page)).toHaveCount(0);
    await panel.hover();
    await expect(peek(page)).toBeVisible();
    await page.mouse.move(400, 20);
    await expect(peek(page)).toHaveCount(0);
  });

  await test.step('with the strip on an earlier moment it has the candle of that moment, and says that the chart goes on', async () => {
    const strip = page.getByRole('slider', { name: 'Time of day' });
    await strip.press('Home');
    await panel.hover();
    await expect(peek(page)).toContainText('The whole day.');
    await expect(candle(page)).toContainText('09:15 to 09:');
    await page.mouse.move(400, 20);
    await expect(peek(page)).toHaveCount(0);
    await strip.press('End');
  });

  await test.step('a line opens it as well, and a press on the stock still opens its record', async () => {
    const lines = await boxOf(page.getByTestId('stage-lines'));
    for (let part = 0.05; part < 0.95 && !(await lit(page).isVisible()); part += 0.02) await page.mouse.move(lines.x + lines.width * 0.15, lines.y + lines.height * part);
    await expect(peek(page)).toHaveAttribute('data-symbol', (await lit(page).getAttribute('data-symbol'))!);
    await page.keyboard.press('Escape');
    await panel.click();
    await expect(page.getByTestId('intel-focus')).toHaveAttribute('data-symbol', symbol);
  });
});

test('where a footprint was recorded, the candle has what was sold and bought at each price', async ({ page }) => {
  const { headers } = await enter(page, 'peekfoot', '/intelligence?q=TESTTWO');
  test.skip(!(await recordedStocks(page, headers)).includes('TESTTWO'), 'this stack records no footprint');
  const answer = (await (await page.request.get(`${API}/footprint/bars?charts=NSE:TESTTWO:15`, { headers })).json()) as { charts: Array<{ bars: Bar[] }> };
  const [before, last] = answer.charts[0]!.bars.slice(-2);
  await panels(page).first().hover();
  await expect(peek(page)).toHaveAttribute('data-symbol', 'TESTTWO');
  await expect(candle(page)).toBeVisible();
  const day = (t: number) => new Date(t + 19_800_000).toISOString().slice(0, 10);
  const time = Number(await candle(page).getAttribute('data-time'));
  test.skip(!before || !last || day(before.time) !== day(time), 'the footprint demo plays another day than the feed: see TEST_DAY above');

  await expect(page.getByTestId('stage-peek-rows')).toBeVisible();
  await expect(candle(page)).toContainText('Sides are estimated.');
  await expect(peek(page)).toContainText('TEST DATA');
  const cells = () => page.getByTestId('stage-peek-rows').locator('tbody tr').evaluateAll((rows) => rows.map((r) => Array.from(r.querySelectorAll('td')).map((c) => Number(c.textContent!.replaceAll(',', '')))));
  const sums = async () => (await cells()).reduce((n, c) => [n[0]! + c[0]!, n[1]! + c[1]!], [0, 0]);
  const kept = (b: Bar) => b.rows.reduce(([x, y], r) => [x! + r[1], y! + r[2]], [0, 0]);
  expect((await cells()).length).toBeLessThanOrEqual(8);
  // The newest candle of a live demo goes on growing; the one before it is finished.
  if (time === last!.time) (await sums()).forEach((n, i) => expect(n).toBeGreaterThanOrEqual(kept(last!)[i]!));
  const plot = await boxOf(page.getByTestId('stage-peek-plot'));
  const slot = (before!.time - Date.parse(`${day(before!.time)}T09:15:00+05:30`)) / 900_000;
  await page.mouse.click(plot.x + (plot.width * (slot + 0.5)) / 25, plot.y + plot.height / 2);
  await expect(candle(page)).toHaveAttribute('data-time', String(before!.time));
  expect(await sums()).toEqual(kept(before!));
});
