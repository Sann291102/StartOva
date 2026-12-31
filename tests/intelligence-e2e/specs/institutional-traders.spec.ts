import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, registerAndVerify } from './helpers';

/**
 * An agent's trade, opened from the Portfolio: Tara draws its setup without being
 * asked, on the stock itself or on both the contract and its index. And the tab
 * "Institutional Traders", with the agents at work.
 *
 * Against a RUNNING isolated stack whose prices are TEST DATA. Everything in the app
 * is real. An agent trades only in market hours, so its decision is written into the
 * throwaway database here, around an order the real paper engine fills.
 */
const FEED = process.env.E2E_BRIDGE_URL, DB = process.env.DATABASE_URL;
test.skip(process.env.E2E_FEED_STATE !== 'up' || !FEED || !DB, 'needs the TEST DATA feed and the throwaway database');
test.use({ actionTimeout: 15_000 });
const SLOW = { timeout: 30_000 };

const repo = createRequire(resolve(__dirname, '../../../package.json'));
const { PrismaClient } = repo('@prisma/client') as typeof import('@prisma/client');
const prisma = new PrismaClient({ datasources: { db: { url: DB } } });
test.beforeAll(async ({ request }) => { for (const s of ['TESTTWO', 'NIFTY']) await request.get(`${FEED}/test/setup?symbol=${s}`); });
test.afterAll(async ({ request }) => { for (const s of ['TESTTWO', 'NIFTY']) await request.get(`${FEED}/test/setup?symbol=${s}&off=1`); await prisma.$disconnect(); });

/** Noon of the newest trading day: the candle on which price came back in the test candles. */
function returnedAt(): number {
  const day = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
  let t = Date.parse(`${day}T12:00:00+05:30`);
  while ([0, 6].includes(new Date(t + 19_800_000).getUTCDay()) || t + 300_000 > Date.now()) t -= 86_400_000;
  return t;
}

async function person(page: Page, tag: string, admin: boolean) {
  await registerAndVerify(page, newPerson(tag));
  const token = await accessToken(page), headers = { Authorization: `Bearer ${token}` };
  await grantIntelligence(page.request, token);
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 1440, maxTrades: 50, maxLoss: 500_000 } })).status()).toBe(200);
  const me = (await (await page.request.get(`${API}/auth/me`, { headers })).json()) as { id: string };
  if (admin) await prisma.user.update({ where: { id: me.id }, data: { isAdmin: true } });
  return { id: me.id, headers };
}

/** A paper trade of an agent on this account: the order is the engine's, the decision is written as the agent writes it. */
async function agentTrade(page: Page, who: Awaited<ReturnType<typeof person>>, t: { agent: string; symbol: string; contract: string; quantity: number; option: 'CE' | null; short?: true; stop: number; target: number; spot?: number }) {
  const product = t.option ? 'NRML' : t.short ? 'MIS' : 'CNC';
  const placed = await page.request.post(`${API}/sim/orders`, { headers: who.headers, data: { symbol: t.contract, side: t.short ? 'SELL' : 'BUY', type: 'MARKET', productType: product, quantity: t.quantity } });
  expect(placed.status(), await placed.text()).toBe(201);
  const order = (await placed.json()) as { id: string; instrumentId: string; avgFillPrice: string }, paid = Number(order.avgFillPrice), at = new Date(returnedAt() + 320_000);
  const profile = await prisma.executionProfile.create({ data: { name: `${t.agent}-${order.id}`, agent: t.agent, symbol: t.symbol, accountUserId: who.id, accountScope: 'USER_PAPER', environment: 'PAPER', enabled: false, /** Never: the journey also runs after the hour at which agents close their positions. */ squareOffMinute: 1440 } });
  const intent = await prisma.executionIntent.create({
    data: {
      profileId: profile.id, idempotencyKey: order.id, status: 'FILLED', agent: t.agent, strategyId: 'agent-smc-structure-shift', strategyName: 'Smart Money Structure Shift', symbol: t.symbol, underlyingSpot: t.spot ?? null, side: t.short ? 'SELL' : 'BUY', instrumentKind: t.option ? 'OPTION' : 'EQUITY', optionType: t.option, bias: t.short ? 'bearish' : 'bullish',
      contractSymbol: t.contract, lots: 1, quantity: t.quantity, productType: product, orderType: 'MARKET', plannedEntryPrice: paid, stopPrice: paid * t.stop, targetPrice: paid * t.target, decidedAt: at,
    },
  });
  await prisma.order.update({ where: { id: order.id }, data: { executionIntentId: intent.id, placedByAgent: t.agent } });
  await prisma.executionPosition.create({
    data: { intentId: intent.id, profileId: profile.id, userId: who.id, instrumentId: order.instrumentId, contractSymbol: t.contract, productType: product, symbol: t.symbol, optionType: t.option, state: 'EXITING', quantity: t.quantity, initialQuantity: t.quantity, entryPrice: paid, entryAt: at, stopPrice: paid * t.stop, targetPrice: paid * t.target, highWaterPrice: paid, lowWaterPrice: paid },
  });
  return { order, intent, paid };
}

/** A picture for whoever reviews the drawing, once her hand has come to rest. */
async function picture(page: Page, name: string) {
  await page.getByTestId('trade-chart').scrollIntoViewIfNeeded();
  await page.waitForTimeout(6_000);
  await page.screenshot({ path: `test-results/pictures/${name}.png`, fullPage: true });
}

/** What Tara has on the open chart, by its labels. */
const drawn = (page: Page) => page.getByRole('list', { name: 'Drawn on the chart' }).getByRole('listitem').allTextContents();

const box = (page: Page) => page.getByRole('textbox', { name: 'Message Tara' });
const talk = (page: Page) => page.locator('[aria-live="polite"]').last();
/** Says it to Tara and waits for words of hers that were not there before. */
async function say(page: Page, text: string, answer: RegExp) {
  if (!(await box(page).isVisible())) await page.locator('header').getByRole('button', { name: 'Ask Tara' }).click();
  const seen = async () => ((await talk(page).innerText()).match(new RegExp(answer.source, 'gi')) ?? []).length, before = await seen();
  await box(page).fill(text);
  await box(page).press('Enter');
  await expect.poll(seen, { ...SLOW, message: text }).toBeGreaterThan(before);
  await expect(talk(page)).not.toContainText(/could not reach the server|Verification failed/);
}

const expiry = async (page: Page) => ((await (await page.request.get(`${FEED}/optionchain/expirylist?symbol=NIFTY`)).json()) as { expiries: string[] }).expiries[0]!;

test('a NIFTY 50 option of an agent, opened from the Portfolio: the contract with its position, NIFTY with the setup', async ({ page }) => {
  const me = await person(page, 'agentoption', true), day = await expiry(page);
  const chain = (await (await page.request.get(`${FEED}/optionchain?symbol=NIFTY&expiry=${day}`)).json()) as { spot: number };
  const strike = Math.round(chain.spot / 50) * 50;
  await agentTrade(page, me, { agent: 'sentinel-alpha', symbol: 'NIFTY', contract: `NIFTY:${day.replace(/-/g, '')}:${strike}:CE`, quantity: 75 * 65, option: 'CE', stop: 0.8, target: 1.5, spot: chain.spot });
  await page.goto('/portfolio?view=positions');
  await page.getByRole('table', { name: 'Open positions' }).getByRole('link').first().click();
  await expect(page).toHaveURL(/\/trade\?.*strike=.*setup=position/);
  const story = page.getByTestId('agent-setup');
  await expect(story).toHaveAttribute('data-status', 'ok', SLOW);
  await expect(story).toContainText('Sentinel Alpha Agent');
  await expect(story.getByRole('list', { name: 'Steps of the setup' }).getByRole('listitem').first()).toContainText('Break of structure');
  // The contract: its own premium levels and the moments of the setup.
  await expect.poll(() => drawn(page), SLOW).toEqual(expect.arrayContaining([expect.stringMatching(/^Long Position, target .*\(\+50\.0%\)$/), expect.stringMatching(/^Stop .*\(−20\.0%\)$/), 'Break of structure']));
  await expect(story).toContainText('Long Position');
  await expect(story).toContainText('1 to 2.50');
  // NIFTY beside it, with the setup itself.
  const under = page.getByTestId('setup-underlying');
  await under.scrollIntoViewIfNeeded();
  await expect(under).toHaveAttribute('data-shapes', /^[2-9]/, SLOW);
  await expect(under.locator('canvas').first()).toBeVisible();
  await picture(page, 'option-long-position');
  // Reached without a trade in the address, as from the search or the chain: the agent holds this contract, so she draws it all the same.
  await page.goto(`/trade?symbol=NIFTY&strike=${strike}&type=CE&expiry=${day}`);
  await expect.poll(() => drawn(page), SLOW).toEqual(expect.arrayContaining([expect.stringMatching(/^Long Position, target /)]));
  // And once more when she is asked on the card of the position.
  const again = page.getByRole('region', { name: 'Your position' }).getByRole('button', { name: 'Tara, draw the setup' });
  await expect(again).toBeVisible(SLOW);
  await again.click();
  await expect.poll(() => drawn(page), SLOW).toEqual(expect.arrayContaining([expect.stringMatching(/^Long Position, target /), expect.stringMatching(/^Stop /)]));
  // Or by saying it, in the words of 31 December. She takes it off and puts it back, and names what stands there.
  await say(page, 'remove the setup', /The setup is gone from the chart/);
  await expect.poll(() => drawn(page)).toEqual([]);
  await say(page, 'draw long position for the agent and also agents setup', new RegExp(`This is the Long Position on NIFTY ${strike} CE that Sentinel Alpha Agent took: entry [\\d,.]+, stop [\\d,.]+ \\(−20\\.0%\\), target`));
  await expect.poll(() => drawn(page), SLOW).toEqual(expect.arrayContaining([expect.stringMatching(/^Long Position, target /), expect.stringMatching(/^Stop /), 'Break of structure']));
  await picture(page, 'option-asked-tara');
  await page.getByRole('dialog', { name: /assistant$/ }).getByRole('button', { name: 'Close assistant' }).click();
  // The order leads to the same setup.
  await page.goto('/portfolio?view=orders');
  await page.getByRole('table', { name: 'Orders' }).getByRole('link').first().click();
  await expect(page).toHaveURL(/setup=order/);
  await expect(page.getByTestId('agent-setup')).toHaveAttribute('data-status', 'ok', SLOW);
});

test('a stock an agent sold short: the target stands under the entry and the stop over it', async ({ page }) => {
  const me = await person(page, 'agentshort', true);
  const { order } = await agentTrade(page, me, { agent: 'institutional-stocks', symbol: 'TESTTWO', contract: 'TESTTWO', quantity: 5, option: null, short: true, stop: 1.05, target: 0.9 });
  // By its order: an intraday short is squared off by itself late in the day, its setup stays.
  await page.goto(`/trade?symbol=TESTTWO&setup=order:${order.id}`);
  await expect.poll(() => drawn(page), SLOW).toEqual(expect.arrayContaining([expect.stringMatching(/^Short Position, target .*\(−10\.0%\)$/), expect.stringMatching(/^Stop .*\(\+5\.0%\)$/)]));
  const story = page.getByTestId('agent-setup');
  await expect(story).toContainText('Short Position');
  await expect(story).toContainText('1 to 2.00');
  await picture(page, 'stock-short-position');
});

test('a stock trade shows moments alone to a customer, and says plainly when a trade has no agent', async ({ page }) => {
  const me = await person(page, 'agentstock', false);
  await agentTrade(page, me, { agent: 'institutional-stocks', symbol: 'TESTTWO', contract: 'TESTTWO', quantity: 5, option: null, stop: 0.9137, target: 1.2791 });
  await page.goto('/portfolio?view=positions');
  await page.getByRole('table', { name: 'Open positions' }).getByRole('link', { name: /TESTTWO/ }).click();
  const story = page.getByTestId('agent-setup');
  await expect(story).toHaveAttribute('data-prices', 'false', SLOW);
  await expect(story).toContainText('the agent’s own levels are not shown');
  await expect.poll(() => drawn(page), SLOW).toContain('Break of structure');
  expect((await drawn(page)).filter((l) => /target|^Stop/.test(l))).toEqual([]);
  await say(page, "draw the agent's setup", /own levels are not shown on this account/);
  expect((await drawn(page)).filter((l) => /target|^Stop/.test(l))).toEqual([]);
  await expect(talk(page)).not.toContainText(/, stop [\d,.]+|target [\d,.]+/);
  // By hand: no setup in the address, and the route says why there is none.
  const own = await page.request.post(`${API}/sim/orders`, { headers: me.headers, data: { symbol: 'TESTONE', side: 'BUY', type: 'MARKET', productType: 'CNC', quantity: 1 } });
  const order = (await own.json()) as { id: string };
  expect(await (await page.request.get(`${API}/setups/order/${order.id}`, { headers: me.headers })).json()).toMatchObject({ status: 'none', reason: 'not_an_agent' });
  // On a chart without an agent she draws nothing, and proposes nothing.
  await page.goto('/trade?symbol=TESTONE');
  await expect(page.locator('[data-chart-engine="vela"]').first().locator('canvas').first()).toBeVisible(SLOW);
  await say(page, 'draw a long position', /No agent holds a trade on this chart/);
  // The planner of sentences is a process of its own, and this stack has none. The server is there, so she is not cut off.
  await box(page).fill('draw the wings of the market');
  await box(page).press('Enter');
  await expect(talk(page)).toContainText('draw the wings of the market');
  await expect(page.getByTestId('tara-thinking')).toHaveCount(0, SLOW);
  await expect(talk(page)).not.toContainText('could not reach the server');
  await expect(page.getByRole('dialog', { name: /assistant$/ }).getByRole('status').first()).not.toContainText('Not connected');
});

test('the tab “Institutional Traders” shows the agents at work and each setup step by step', async ({ page }) => {
  await person(page, 'insttab', false);
  // The scan reads once per closed candle, so a setup of the day is written as the watcher writes it (that it does is tested in services/api).
  const at = returnedAt(), step = (key: string, label: string, i: number) => ({ key, label, result: 'pass', text: `${label} was seen.`, at: at - (6 - i) * 300_000, price: 9_876.5 });
  await prisma.institutionalSetup.deleteMany({ where: { symbol: 'JOURNEY' } });
  await prisma.institutionalSetup.create({ data: { setupKey: `JOURNEY|${Date.now()}`, symbol: 'JOURNEY', kind: 'STOCK', side: 'long', ruleVersion: 'institutional-v1', state: 'returned', sweepAt: new Date(Math.max(at, Date.now() - 60_000)), candleAt: new Date(at), returnedAt: new Date(at), stepsDone: 4, steps: [step('sweep', 'Sweep', 1), step('structure', 'Break of structure', 3), step('order_block', 'Order block', 2), step('return', 'Return to the block', 6)], levels: { extreme: 9_876.5 }, biggerResult: 'pass' } });
  await page.goto('/intelligence');
  await page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'Institutional Traders' }).click();
  const view = page.getByTestId('inst-view');
  await expect(view).toHaveAttribute('data-status', 'ok', SLOW);
  await expect(view.getByTestId('inst-agent')).toHaveCount(5);
  // A customer gets no paper trades, no results of the test, and no price of a setup.
  await expect(page.getByTestId('inst-trades')).toHaveCount(0);
  await expect(page.getByTestId('inst-test')).toHaveCount(0);
  await view.locator('[data-testid="inst-setup"][data-symbol="JOURNEY"]').click(SLOW);
  const panel = page.getByTestId('inst-setup-panel');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Order block' }).first()).toContainText('Done');
  await expect(panel).not.toContainText('Entry, if traded');
  await expect(page.locator('body')).not.toContainText('9,876');
  // The agents that were there before keep their place.
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'Agents', exact: true }).click();
  await expect(page.getByTestId('intel-agents-view')).toBeVisible();
});
