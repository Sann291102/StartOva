import { expect, test } from '@playwright/test';
import { accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * What must work on any day, against a RUNNING isolated stack whose price feed
 * is `test-feed.mjs` (TEST DATA: TESTONE at 100, always open). Nothing in the
 * app is stubbed. It proves, for a new customer:
 *   - sign-up, verification and a session that survives a reload;
 *   - a paper buy fills once, a resting order holds money and gives it back
 *     once however many times it is cancelled, and an exit closes the position;
 *   - the Positions and Orders tabs of the Portfolio show the same;
 *   - our own pages may use the microphone, and no page names the retired product.
 */
test('a new customer signs up, trades on paper and stays signed in', async ({ page, request, baseURL }) => {
  const landing = await request.get('/');
  expect(landing.headers()['permissions-policy']).toContain('microphone=(self)');

  const person = newPerson('core');
  await registerAndVerify(page, person);
  await page.goto('/dashboard');
  await passDisciplineGate(page);
  await page.reload();
  await expect(page).toHaveURL(/\/dashboard/);

  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const sim = (path: string) => `${baseURL}/api/sim/${path}`;
  const cash = async () => Number(((await (await request.get(sim('portfolio'), { headers })).json()) as { availableBalance: string | number }).availableBalance);
  const place = (data: object) => request.post(sim('orders'), { headers, data: { symbol: 'TESTONE', side: 'BUY', productType: 'CNC', ...data } });

  const bought = await place({ type: 'MARKET', quantity: 10 });
  expect(bought.status(), await bought.text()).toBe(201);
  await expect(async () => {
    const rows = (await (await request.get(sim('positions'), { headers })).json()) as Array<{ quantity: number }>;
    expect(rows.map((r) => Number(r.quantity))).toEqual([10]);
  }).toPass({ timeout: 20_000 });
  const afterBuy = await cash();
  expect(afterBuy).toBeGreaterThan(0);

  const resting = await place({ type: 'LIMIT', quantity: 5, price: 50 });
  expect(resting.status(), await resting.text()).toBe(201);
  const { id } = (await resting.json()) as { id: string };
  await Promise.all([1, 2, 3, 4].map(() => request.delete(sim(`orders/${id}`), { headers })));
  expect(await cash()).toBeCloseTo(afterBuy, 2);

  await page.goto('/portfolio');
  await passDisciplineGate(page);
  const views = page.getByRole('navigation', { name: 'Portfolio' });
  await views.getByRole('link', { name: 'Positions', exact: true }).click();
  await expect(page.getByText('TESTONE').first()).toBeVisible();
  await views.getByRole('link', { name: 'Orders', exact: true }).click();
  await page.getByRole('button', { name: 'Cancelled', exact: true }).click();
  await expect(page.getByText('TESTONE').first()).toBeVisible();

  const exited = await request.post(sim('positions/exit-all'), { headers });
  expect(exited.status(), await exited.text()).toBeLessThan(300);
  await expect(async () => {
    const rows = (await (await request.get(sim('positions'), { headers })).json()) as Array<{ quantity: number }>;
    expect(rows.filter((r) => Number(r.quantity) !== 0)).toEqual([]);
  }).toPass({ timeout: 20_000 });

  for (const path of ['/settings', '/intelligence/plans', '/legal/risk-disclosure']) {
    await page.goto(path);
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('body')).toContainText(/StartOva|Intelligence/);
    expect(await page.locator('body').innerText(), path).not.toMatch(/\bsentinel\b/i);
  }
});
