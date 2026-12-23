/**
 * Task 9B: where prices come from, how current they are, and who saw them.
 *
 * Run against the isolated stack with the bridge in ONE display mode, given
 * here as E2E_DISPLAY_DELAY_MIN (0 = live, the default; 15 = delayed). Only one
 * bridge runs at a time: every bridge holds a Dhan connection and the account
 * allows five.
 *
 * Real stack, real bridge, real database; nothing is stubbed.
 */
import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

const BRIDGE = process.env.E2E_BRIDGE_URL || 'http://127.0.0.1:4610';
const DELAY_MIN = Number(process.env.E2E_DISPLAY_DELAY_MIN || '0');
const DELAYED = DELAY_MIN > 0;

type Quote = { updatedAt?: string | null; ltp?: number | null };
type Snapshot = {
  indices: Quote[];
  stocks: Quote[];
  display?: { mode: string; delayMinutes: number; via: string; warmingUp: boolean };
};

function newestMs(s: Snapshot): number | null {
  let newest: number | null = null;
  for (const q of [...s.indices, ...s.stocks]) {
    const at = q.updatedAt ? Date.parse(q.updatedAt) : NaN;
    if (Number.isFinite(at) && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

test.describe('market-data display (Task 9B)', () => {
  test(`the bridge and the screen say ${DELAYED ? `${DELAY_MIN}-minute delayed` : 'live'} prices, and where from`, async ({ page, request }) => {
    test.setTimeout(180_000);

    // The bridge stamps its status and every snapshot.
    const status = await (await request.get(`${BRIDGE}/status`)).json();
    expect(status.display).toMatchObject({ mode: DELAYED ? 'delayed' : 'live', delayMinutes: DELAY_MIN, via: 'Dhan' });

    const snap = (await (await request.get(`${BRIDGE}/quotes`)).json()) as Snapshot;
    expect(snap.display?.mode).toBe(DELAYED ? 'delayed' : 'live');

    if (DELAYED) {
      // No price younger than the delay, ever: either none yet (warming up)
      // or the newest is at least the delay old.
      const newest = newestMs(snap);
      if (snap.display?.warmingUp) {
        expect(snap.indices).toHaveLength(0);
        expect(snap.stocks).toHaveLength(0);
      } else if (newest !== null) {
        expect(Date.now() - newest).toBeGreaterThanOrEqual(DELAY_MIN * 60_000 - 1_000);
      }

      // Candles stop before the window.
      const candles = (await (await request.get(`${BRIDGE}/candles?symbol=NIFTY&interval=5m&days=1`)).json()) as {
        candles: { timestamp: number }[];
      };
      for (const c of candles.candles) {
        expect(c.timestamp + 5 * 60_000).toBeLessThanOrEqual(Date.now() - DELAY_MIN * 60_000);
      }

      // No option chain while delayed, and the reason is named.
      const chain = await (await request.get(`${BRIDGE}/optionchain?symbol=NIFTY&expiry=2026-12-30`)).json();
      expect(chain.fault).toBe('delayed-display');
      expect(chain.strikes).toEqual([]);
    }

    // The customer's screen. The ticker is on every workspace page.
    await registerAndVerify(page, newPerson('mdlabel'));
    await page.goto('/dashboard');
    await passDisciplineGate(page);
    const source = page.getByTestId('ticker-display-source');
    await expect(source).toContainText('via Dhan', { timeout: 30_000 });
    if (DELAYED) {
      const warming = snap.display?.warmingUp === true;
      if (warming) {
        await expect(source.getByText('Delayed prices starting')).toBeVisible();
        await expect(page.getByTestId('home-display-source')).toContainText(`shown ${DELAY_MIN} minutes late`);
      } else {
        await expect(source).toContainText(`Delayed ${DELAY_MIN} min`);
        await expect(source.getByText('Market live')).toHaveCount(0);
        await expect(page.getByTestId('home-display-source')).toContainText(`Prices are delayed by ${DELAY_MIN} minutes.`);
      }
      await page.screenshot({ path: `test-results/display-delayed${warming ? '-warming' : ''}.png` });
    } else {
      await expect(source).not.toContainText('Delayed');
      await expect(source.getByText('Market open', { exact: true })).toHaveCount(0);
      await expect(page.getByTestId('home-display-source')).toHaveText(/Data via Dhan\./);
      await page.screenshot({ path: 'test-results/display-live.png' });
    }
  });

  test('signed-in customers are counted once a day per mode; only operators can read the count', async ({ page, request }) => {
    test.setTimeout(180_000);
    const person = newPerson('mddisplay');
    await registerAndVerify(page, person);
    await page.goto('/dashboard');
    await passDisciplineGate(page);
    const token = await accessToken(page);
    const me = (await (await request.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { id: string };

    const adminToken = process.env.E2E_ADMIN_API_TOKEN;
    if (!adminToken) throw new Error('Set E2E_ADMIN_API_TOKEN to the isolated stack operator token.');
    const url = `${API}/admin/market-data/audience?days=2`;

    // Guards: nobody, a customer, a customer with the operator token, an admin without it.
    expect((await request.get(url)).status()).toBe(401);
    expect((await request.get(url, { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(401);
    expect(
      (await request.get(url, { headers: { Authorization: `Bearer ${token}`, 'x-admin-token': adminToken } })).status(),
    ).toBe(403);

    // The customer's own row exists (written by their authenticated requests above).
    const dbUrl = process.env.E2E_DATABASE_URL;
    if (!dbUrl) throw new Error('Set E2E_DATABASE_URL to the isolated stack database.');
    const requireFromRepo = createRequire(resolve(__dirname, '../../../package.json'));
    const { PrismaClient } = requireFromRepo('@prisma/client') as typeof import('@prisma/client');
    const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    try {
      const metric = DELAYED ? 'md_viewer_delayed' : 'md_viewer_live';
      await expect
        .poll(async () => prisma.usageCounter.count({ where: { userId: me.id, metric } }), { timeout: 15_000 })
        .toBe(1);

      // Make this throwaway account an admin on the isolated database, then read the count.
      await prisma.user.update({ where: { id: me.id }, data: { isAdmin: true } });
      const res = await request.get(url, { headers: { Authorization: `Bearer ${token}`, 'x-admin-token': adminToken } });
      expect(res.status(), await res.text()).toBe(200);
      const body = (await res.json()) as {
        policy: { mode: string; delayMinutes: number; via: string };
        days: { day: string; live: number; delayed: number }[];
      };
      expect(body.policy).toEqual({ mode: DELAYED ? 'delayed' : 'live', delayMinutes: DELAY_MIN, via: 'Dhan' });
      expect(body.days).toHaveLength(2);
      const today = body.days[0];
      expect(DELAYED ? today.delayed : today.live).toBeGreaterThanOrEqual(1);
      // Counts only: no identities in the response.
      expect(JSON.stringify(body)).not.toContain(me.id);
      expect(JSON.stringify(body)).not.toContain(person.email);
      // Still one row after many more requests the same day.
      for (let i = 0; i < 3; i++) await request.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
      expect(await prisma.usageCounter.count({ where: { userId: me.id, metric } })).toBe(1);
    } finally {
      await prisma.$disconnect();
    }
  });
});
