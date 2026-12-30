import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * How many fair value gaps Tara draws, and where: on the Trade page of a RUNNING isolated
 * stack with the TEST DATA prices of `test-feed.mjs`. What she says is checked against
 * gaps worked out here from the same candles.
 */
const FEED = process.env.E2E_BRIDGE_URL;
test.skip(process.env.E2E_FEED_STATE !== 'up' || !FEED, 'needs the TEST DATA feed');

interface Bar { timestamp: number; high: number; low: number }
interface Gap { side: 'bullish' | 'bearish'; bottom: number; top: number; at: number }

/** Three bars, the first and the third do not touch. Newest last. */
async function gapsOf(page: Page, symbol: string): Promise<Gap[]> {
  const { candles } = (await (await page.request.get(`${FEED}/candles?symbol=${symbol}&interval=1d`)).json()) as { candles: Bar[] };
  // The chart adds the day that is running, from the live price.
  const { indices } = (await (await page.request.get(`${FEED}/quotes`)).json()) as { indices: Array<{ symbol: string; high: number; low: number }> };
  const live = indices.find((q) => q.symbol === symbol)!;
  candles.push({ timestamp: Date.now(), high: live.high, low: live.low });
  return candles.slice(2).flatMap((c, i): Gap[] => {
    const a = candles[i]!;
    if (a.high < c.low) return [{ side: 'bullish', bottom: a.high, top: c.low, at: c.timestamp }];
    if (a.low > c.high) return [{ side: 'bearish', bottom: c.high, top: a.low, at: c.timestamp }];
    return [];
  });
}

const chart = (page: Page) => page.locator('[data-chart-engine="vela"]').first();
const talk = (page: Page) => page.locator('[aria-live="polite"]').last();
const box = (page: Page) => page.getByRole('textbox', { name: 'Message Tara' });
/** Her words with the steps under them, which stand folded in the panel. */
const told = (page: Page) => talk(page).evaluate((el) => { el.querySelectorAll('details').forEach((d) => { d.open = true; }); return (el as HTMLElement).innerText; });

/** Asks, and gives back the words of the newest answer when the drawing is done. */
async function ask(page: Page, text: string, answer: RegExp): Promise<string> {
  // The examples of an empty talk go with the first question.
  const examples = talk(page).getByRole('list', { name: 'Examples' }), before = (await told(page)).length - ((await examples.count()) ? (await examples.innerText()).length : 0);
  await box(page).fill(text);
  await box(page).press('Enter');
  const fresh = async () => (await told(page)).slice(before).replace(/\s+/g, ' ');
  await expect.poll(fresh, { timeout: 30_000 }).toMatch(answer);
  await expect(page.getByTestId('tara-doing')).toHaveCount(0, { timeout: 15_000 });
  return fresh();
}

const NAMED = /(bullish|bearish) (\d+(?:\.\d+)?)–(\d+(?:\.\d+)?)/g;
/** The gaps an answer names, found again among the real ones. */
function named(answer: string, gaps: Gap[]): Gap[] {
  return Array.from(answer.matchAll(NAMED)).map(([, side, bottom, top]) => {
    const found = gaps.findLast((g) => g.side === side && Math.abs(g.bottom - Number(bottom)) < 0.011 && Math.abs(g.top - Number(top)) < 0.011);
    expect(found, `${side} ${bottom}–${top} is a real gap of this chart`).toBeTruthy();
    return found!;
  });
}

async function openChart(page: Page, tag: string, address: string) {
  await registerAndVerify(page, newPerson(tag));
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 390, maxTrades: 20, maxLoss: 500_000 } })).status()).toBe(200);
  await page.goto(address);
  await expect(chart(page).locator('canvas').first()).toBeVisible({ timeout: 60_000 });
  await page.locator('header').getByRole('button', { name: 'Ask Tara' }).click();
  await expect(box(page)).toBeVisible();
}

test('one means one, a few are the major ones, and above twenty nothing is drawn', async ({ page }) => {
  await openChart(page, 'fvgcount', '/trade?symbol=NIFTY');
  const gaps = await gapsOf(page, 'NIFTY');
  expect(gaps.length, 'the test prices must leave gaps').toBeGreaterThan(5);

  const one = await ask(page, 'Draw only one latest FVG', /^(?=.*fvg zones are on the chart).*The latest fair value gap on screen: .*drew 1\b/);
  expect(named(one, gaps)).toEqual([gaps.at(-1)]);

  const few = await ask(page, 'FVG', /^(?=.*fvg zones are on the chart).*major ones of \d+ fair value gaps on screen: .*drew \d/);
  const drawn = Number(/The (\d) major ones/.exec(few)![1]);
  expect(drawn).toBeLessThanOrEqual(4);
  expect(few).toContain(`drew ${drawn}`);
  expect(named(few, gaps)).toHaveLength(drawn);

  // The left part only: her window lies over the right one, and the price scale counts seconds.
  const area = (await chart(page).boundingBox())!;
  const picture = async () => { await page.mouse.move(5, 5); await page.waitForTimeout(400); return page.screenshot({ clip: { x: area.x, y: area.y, width: area.width * 0.55, height: Math.min(area.height, 700) } }); };
  const before = await picture();
  const refused = await ask(page, 'draw 25 FVGs', /I can draw 20 fair value gaps at most\. Ask for 20 or fewer\./);
  expect(refused).not.toMatch(/drew \d/);
  expect((await picture()).equals(before), 'the chart stays as it was').toBe(true);

  await ask(page, 'draw 20 FVGs', /^(?=.*fvg zones are on the chart).*(You asked for 20\. The part of the chart you see has \d+|20 major ones of|20 fair value gaps on screen)/);
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
});

test('only the part on screen counts: earlier bars on screen, an earlier gap', async ({ page }) => {
  await openChart(page, 'fvgview', '/trade?symbol=NIFTY');
  const gaps = await gapsOf(page, 'NIFTY');
  // Closer, so that not every bar is on screen, and then back in time.
  const area = (await chart(page).boundingBox())!;
  const middle = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -240); await page.waitForTimeout(80); }
  for (let i = 0; i < 2; i++) {
    await page.mouse.move(area.x + area.width * 0.3, middle.y);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * 0.6, middle.y, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(700);
  }
  const answer = await ask(page, 'Draw only one latest FVG', /^(?:(?=.*fvg zones are on the chart).*The latest fair value gap on screen: .*drew 1\b|.*There is no fair value gap on the part of the chart you see.*drew 0\b)/);
  if (/There is no fair value gap/.test(answer)) {
    expect(answer).toContain('so I drew nothing');
    expect(answer).not.toMatch(NAMED);
  } else {
    expect(named(answer, gaps)[0]!.at).toBeLessThan(gaps.at(-1)!.at);
  }
});
