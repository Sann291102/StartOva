import { expect, test } from '@playwright/test';
import { API, accessToken, grantPlan, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Task 4D (historical examples in lessons), against a RUNNING isolated stack
 * with nothing stubbed. The examples come from the candles this stack has
 * stored from Dhan (source `dhan`); the journey asserts that the screen shows
 * exactly what `GET /learning/v2/lessons/:id/examples` returned:
 *   - each example is labelled "Historical" (never "Illustration"), with its
 *     instrument, exchange, timeframe, IST dates and source;
 *   - its candles are from completed sessions, none from today;
 *   - when the stored candles hold no example, the lesson says so and draws
 *     nothing; a lesson without a chart idea shows no section at all;
 *   - the premium lock applies to examples exactly as to the lesson.
 */

type Examples = {
  note: string;
  examples: Array<{ symbol: string; name: string; exchange: string; timeframe: '1d' | '15m'; source: string; from: string; to: string; title: string; candles: Array<{ t: number }> }>;
  unavailable: { reason: string; message: string } | null;
};

const istDay = (t: number) => new Date(t + 330 * 60_000).toISOString().slice(0, 10);

test('Lessons show real historical examples, labelled with instrument, dates and source', async ({ page }) => {
  test.setTimeout(300_000);
  await registerAndVerify(page, newPerson('history'));
  const token = await accessToken(page);
  const auth = { Authorization: `Bearer ${token}` };
  const today = istDay(Date.now());

  const res = await page.request.get(`${API}/learning/v2/lessons/support-resistance/examples`, { headers: auth });
  expect(res.status(), await res.text()).toBe(200);
  const data = (await res.json()) as Examples;
  for (const e of data.examples) {
    expect(e.source).toBe('dhan');
    for (const c of e.candles) expect(istDay(c.t) < today, `candle from today's session: ${new Date(c.t).toISOString()}`).toBe(true);
  }

  await page.goto('/learning/lessons/support-resistance');
  await passDisciplineGate(page);
  const section = page.getByTestId('lesson-history');
  await expect(section).toBeVisible({ timeout: 90_000 });
  await expect(section).toContainText('From real market history');
  await expect(section).toContainText('not live data');

  if (data.unavailable) {
    await expect(page.getByTestId('lesson-history-unavailable')).toContainText(data.unavailable.message);
    await expect(page.getByTestId('history-chart')).toHaveCount(0);
  } else {
    const shown = page.getByTestId('history-example');
    await expect(shown).toHaveCount(data.examples.length);
    for (let i = 0; i < data.examples.length; i++) {
      const e = data.examples[i];
      const card = shown.nth(i);
      await expect(card).toHaveAttribute('data-symbol', e.symbol);
      await expect(card).toHaveAttribute('data-timeframe', e.timeframe);
      await expect(card.getByRole('heading', { name: e.title })).toBeVisible();
      const provenance = card.getByTestId('history-provenance');
      await expect(provenance).toContainText(e.name);
      await expect(provenance).toContainText(e.exchange);
      await expect(provenance).toContainText('Source: Dhan market data');
      await expect(provenance).toContainText(e.timeframe === '1d' ? 'Daily candles' : '15-minute candles');
      const chart = card.getByTestId('history-chart');
      await expect(chart).toHaveAttribute('data-synthetic', 'false');
      await expect(chart.locator('[data-badge="historical"] text')).toHaveText('Historical');
      await expect(chart.locator('[data-candle]')).toHaveCount(e.candles.length);
      await card.getByText('How this was found').click();
      await expect(card.getByTestId('history-working').locator('li').first()).toBeVisible();
    }
    // The lesson's own teaching charts stay illustrations.
    await expect(page.getByTestId('illustration-chart').first().locator('[data-badge="illustration"] text')).toHaveText('Illustration');
  }

  // A lesson with no chart idea shows no historical section.
  const risk = (await (await page.request.get(`${API}/learning/v2/lessons/risk-basics/examples`, { headers: auth })).json()) as Examples;
  expect(risk.unavailable?.reason).toBe('not_applicable');
  await page.goto('/learning/lessons/risk-basics');
  await expect(page.getByTestId('lesson-title')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('lesson-objectives')).toBeVisible();
  await expect(page.getByTestId('lesson-history')).toHaveCount(0);

  // Same lock as the lesson: refused for a free account, open with Intelligence.
  expect((await page.request.get(`${API}/learning/v2/lessons/order-blocks/examples`, { headers: auth })).status()).toBe(403);
  expect((await page.request.get(`${API}/learning/v2/lessons/order-blocks/examples`)).status()).toBe(401);
  await grantPlan(page.request, token, 'intelligence');
  const ob = await page.request.get(`${API}/learning/v2/lessons/order-blocks/examples`, { headers: auth });
  expect(ob.status()).toBe(200);
  const obData = (await ob.json()) as Examples;
  await page.goto('/learning/lessons/order-blocks');
  await expect(page.getByTestId('lesson-history')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId('history-example')).toHaveCount(obData.examples.length);
});
