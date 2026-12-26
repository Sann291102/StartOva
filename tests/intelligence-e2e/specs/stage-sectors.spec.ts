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

const blocks = (page: Page) => page.getByTestId('stage-sector');
const peek = (page: Page) => page.getByTestId('stage-peek');
const candle = (page: Page) => page.getByTestId('stage-peek-candle');
const lit = (page: Page) => page.getByTestId('stage-lit');
const boxOf = async (l: Locator) => (await l.boundingBox())!;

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

test('every stock stands in the block of its sector, and a sector lights up as a whole', async ({ page }) => {
  const { stocks } = await enter(page, 'sectors');
  const shown = await blocks(page).evaluateAll((all) => all.map((b) => { const d = (b as SVGGElement).dataset; const r = b.querySelector('rect')!; return { name: d.name!, up: Number(d.up), down: Number(d.down), of: Number(d.of), x: r.getBoundingClientRect().x }; }));
  expect(shown.reduce((n, b) => n + b.of, 0)).toBe(stocks.length);
  const count = (list: Stock[]) => ({ up: list.filter((s) => s.changePct > 0).length, down: list.filter((s) => s.changePct < 0).length, of: list.length });
  const named = new Set(shown.map((b) => b.name));
  for (const b of shown) {
    const own = stocks.filter((s) => (b.name === 'Other' || b.name === 'All stocks' ? !s.sector || !named.has(s.sector) || s.sector === b.name : s.sector === b.name));
    expect({ up: b.up, down: b.down, of: b.of }, b.name).toEqual(count(own));
  }

  await test.step('the small chart of all moves is inside the graph, the clock and the count are over the bar', async () => {
    const [graph, steps, clock, bar, tile] = await Promise.all([page.getByTestId('stage-lines'), page.getByTestId('stage-steps'), page.getByTestId('stage-clock'), page.getByTestId('stage-bar'), page.getByTestId('stage-tile').last()].map(boxOf)) as [Box, Box, Box, Box, Box];
    expect(steps.x).toBeGreaterThanOrEqual(graph.x - 4);
    expect(steps.x + steps.width).toBeLessThan(graph.x + graph.width / 2);
    expect(steps.y).toBeGreaterThanOrEqual(graph.y);
    expect(steps.y + steps.height).toBeLessThan(graph.y + graph.height);
    expect(clock.y + clock.height).toBeLessThan(bar.y);
    expect(Math.abs(clock.x - bar.x)).toBeLessThan(4);
    expect(bar.x + bar.width).toBeLessThan(tile.x);
    await expect(page.getByTestId('stage-count')).toHaveText(`${count(stocks).up} up · ${count(stocks).down} down`);
  });

  await test.step('pointing at a block lights the sector: its panels stay, the others step back', async () => {
    test.skip(shown.length < 3, 'this stack has not read its sectors yet');
    const block = blocks(page).nth(1);
    const name = shown[1]!.name;
    const at = await boxOf(block);
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 3 });
    await expect(page.getByTestId('stage-text')).toContainText(`${name} is lit: ${shown[1]!.up} up and ${shown[1]!.down} down of its ${shown[1]!.of} stocks`);
    await expect(block).not.toHaveAttribute('data-faded', 'true');
    await expect(blocks(page).nth(0)).toHaveAttribute('data-faded', 'true');
    const sectorOf = new Map(stocks.map((s) => [s.symbol, s.sector]));
    for (const p of await page.locator('[data-testid="stage-tile"], [data-testid="stage-card"]').evaluateAll((all) => all.map((a) => ({ symbol: (a as SVGAElement).dataset.symbol!, opacity: (a as SVGAElement).style.opacity })))) {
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
});
type Box = { x: number; y: number; width: number; height: number };

test('the time strip works in its new place: by mouse, by keys, and with the day that plays', async ({ page }) => {
  const { stocks } = await enter(page, 'strip');
  test.skip(!stocks.some((s) => s.history.status === 'ok'), 'this stack has no candles yet');
  const stage = page.getByTestId('intel-stage');
  const strip = page.getByRole('slider', { name: 'Time of day' });
  const [graph, box] = [await boxOf(page.getByTestId('stage-lines')), await boxOf(strip)];
  expect(box.y, 'under the graph').toBeGreaterThan(graph.y + graph.height);
  const newest = (await stage.getAttribute('data-at'))!;
  const before = await blocks(page).evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return [(b as SVGGElement).dataset.name, Math.round(r.y), Math.round(r.height)]; }));

  await page.mouse.move(box.x + box.width - 7, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  const dragged = (await stage.getAttribute('data-at'))!;
  expect(dragged).toMatch(/^1[01]:/);
  await expect(page.getByTestId('stage-clock')).toHaveText(dragged);
  await expect(page.getByTestId('stage-headline')).toContainText(`At ${dragged}`);
  const counts = (await page.getByTestId('stage-count').textContent())!.match(/\d+/g)!.map(Number);
  await expect(strip).toHaveAttribute('aria-valuetext', `${dragged}, ${counts[0]} up, ${counts[1]} down`);
  const sums = await blocks(page).evaluateAll((all) => all.reduce((n, b) => [n[0]! + Number((b as SVGGElement).dataset.up), n[1]! + Number((b as SVGGElement).dataset.down)], [0, 0]));
  expect(sums, 'the blocks count the same moment').toEqual(counts);
  expect(await blocks(page).evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return [(b as SVGGElement).dataset.name, Math.round(r.y), Math.round(r.height)]; })), 'the blocks stand still').toEqual(before);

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
  await page.getByRole('button', { name: 'Pause' }).click();
});

test('a mouse that rests on a stock opens its chart, with the newest candle on the right', async ({ page }) => {
  const { headers, stocks } = await enter(page, 'peek');
  const tile = page.getByTestId('stage-tile').first();
  const symbol = (await tile.getAttribute('data-symbol'))!;
  const box = await boxOf(tile);

  await test.step('a way across opens nothing, a rest does', async () => {
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.move(box.x + 40, box.y - 60, { steps: 4 });
    await page.mouse.move(5, 5);
    await page.waitForTimeout(700);
    await expect(peek(page)).toHaveCount(0);
    await tile.hover();
    await expect(peek(page)).toHaveAttribute('data-symbol', symbol);
    await expect(lit(page)).toHaveAttribute('data-symbol', symbol);
  });

  await test.step('it stands beside the stock, inside the picture, with the candle on its right', async () => {
    if (stocks.find((s) => s.symbol === symbol)!.history.status !== 'ok') return;
    await expect(candle(page)).toBeVisible();
    const [card, right, graph, screen] = [await boxOf(peek(page)), await boxOf(candle(page)), await boxOf(page.getByTestId('stage-bar')), await boxOf(page.getByTestId('intel-stage'))];
    expect(card.y >= box.y + box.height || card.y + card.height <= box.y, 'it does not cover its stock').toBe(true);
    expect(card.x).toBeGreaterThan(graph.x + graph.width);
    expect(card.x + card.width).toBeLessThanOrEqual(screen.x + screen.width + 1);
    expect(card.y + card.height).toBeLessThanOrEqual(screen.y + screen.height);
    expect(right.x).toBeGreaterThan((await boxOf(page.getByTestId('stage-peek-plot'))).x + 200);
    // Not recorded: the plain numbers of the candle, and no made-up sides.
    await expect(page.getByTestId('stage-peek-plain')).toContainText('Close');
    await expect(candle(page)).toContainText(/no footprint|No footprint/);
    await expect(page.getByTestId('stage-peek-rows')).toHaveCount(0);

    // The mouse can go into it, choose a candle and another length.
    await expect(peek(page)).toHaveAttribute('data-minutes', '15');
    const plot = await boxOf(page.getByTestId('stage-peek-plot'));
    const newest = Number(await candle(page).getAttribute('data-time'));
    await page.mouse.move(plot.x + plot.width * 0.1, plot.y + plot.height / 2, { steps: 5 });
    await page.waitForTimeout(700);
    await expect(peek(page), 'it stays under the mouse').toHaveAttribute('data-symbol', symbol);
    await page.mouse.click(plot.x + plot.width * 0.1, plot.y + plot.height / 2);
    await expect.poll(async () => Number(await candle(page).getAttribute('data-time'))).toBeLessThan(newest);
    const candles = Number(await peek(page).getAttribute('data-candles'));
    await peek(page).getByRole('button', { name: '5m', exact: true }).click();
    await expect(peek(page)).toHaveAttribute('data-minutes', '5');
    expect(Number(await peek(page).getAttribute('data-candles'))).toBeGreaterThan(candles * 2);
    await page.getByRole('button', { name: 'Close this candle' }).click();
    await expect(candle(page)).toHaveCount(0);
    await expect(peek(page)).toBeVisible();
  });

  await test.step('Escape closes it, and it does not come back under the same mouse; leaving closes it too', async () => {
    await page.keyboard.press('Escape');
    await expect(peek(page)).toHaveCount(0);
    const other = page.getByTestId('stage-tile').nth(1);
    await other.hover();
    await expect(peek(page)).toHaveAttribute('data-symbol', (await other.getAttribute('data-symbol'))!);
    await page.keyboard.press('Escape');
    const at = await boxOf(other);
    await page.mouse.move(at.x + 12, at.y + 12);
    await page.waitForTimeout(700);
    await expect(peek(page)).toHaveCount(0);
    await tile.hover();
    await expect(peek(page)).toBeVisible();
    await page.mouse.move(400, 20);
    await expect(peek(page)).toHaveCount(0);
  });

  await test.step('a line opens it as well, and a press on the stock still opens its record', async () => {
    const lines = await boxOf(page.getByTestId('stage-lines'));
    for (let part = 0.1; part < 0.95 && !(await lit(page).isVisible()); part += 0.03) await page.mouse.move(lines.x + lines.width * 0.5, lines.y + lines.height * part);
    await expect(peek(page)).toHaveAttribute('data-symbol', (await lit(page).getAttribute('data-symbol'))!);
    await page.keyboard.press('Escape');
    await tile.click();
    await expect(page.getByTestId('intel-focus')).toHaveAttribute('data-symbol', symbol);
  });

  await test.step('where a footprint was recorded, it has what was sold and bought at each price', async () => {
    const { available } = (await (await page.request.get(`${API}/footprint/access`, { headers })).json()) as { available: boolean };
    if (!available) return;
    const answer = (await (await page.request.get(`${API}/footprint/bars?charts=NSE:TESTTWO:15`, { headers })).json()) as { charts: Array<{ bars: Array<{ time: number; rows: [number, number, number][] }> }> };
    const [before, last] = answer.charts[0]?.bars.slice(-2) ?? [];
    await page.goto('/intelligence?q=TESTTWO');
    await page.locator('a[data-symbol="TESTTWO"]').hover({ timeout: 60_000 });
    await expect(peek(page)).toHaveAttribute('data-symbol', 'TESTTWO');
    await peek(page).getByRole('button', { name: '15m', exact: true }).click();
    const day = (t: number) => new Date(t + 19_800_000).toISOString().slice(0, 10);
    const time = Number(await candle(page).getAttribute('data-time'));
    if (!before || !last || day(before.time) !== day(time)) return;
    await expect(page.getByTestId('stage-peek-rows')).toBeVisible();
    await expect(candle(page)).toContainText('Sides are estimated.');
    await expect(peek(page)).toContainText('TEST DATA');
    const cells = async () => page.getByTestId('stage-peek-rows').locator('tbody tr').evaluateAll((rows) => rows.map((r) => Array.from(r.querySelectorAll('td')).map((c) => Number(c.textContent!.replaceAll(',', '')))));
    const sums = async () => (await cells()).reduce((n, c) => [n[0]! + c[0]!, n[1]! + c[1]!], [0, 0]);
    const recorded = (b: { rows: [number, number, number][] }) => b.rows.reduce(([x, y], r) => [x + r[1], y + r[2]], [0, 0]);
    expect((await cells()).length).toBeLessThanOrEqual(8);
    // The newest candle of a live demo goes on growing; the one before it is finished.
    if (time === last.time) (await sums()).forEach((n, i) => expect(n).toBeGreaterThanOrEqual(recorded(last)[i]!));
    const plot = await boxOf(page.getByTestId('stage-peek-plot'));
    const slot = (before.time - Date.parse(`${day(before.time)}T09:15:00+05:30`)) / 900_000;
    await page.mouse.click(plot.x + (plot.width * (slot + 0.5)) / 25, plot.y + plot.height / 2);
    await expect(candle(page)).toHaveAttribute('data-time', String(before.time));
    expect(await sums()).toEqual(recorded(before));
  });
});
