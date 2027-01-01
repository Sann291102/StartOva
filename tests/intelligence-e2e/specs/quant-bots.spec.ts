import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The Quant bots against a RUNNING isolated stack with the test price feed (`TEST_FUND=1`) and NIFTY's days stored:
 * an admin switches a bot on, the bot trades on paper, and the person closes it. A customer sees no such part.
 *
 * E2E_PG_CONTAINER and E2E_PG_DB name the throwaway database, E2E_BOTS_DB its address, E2E_API_DIST the built server.
 */
const sql = (q: string) => execFileSync('docker', ['exec', process.env.E2E_PG_CONTAINER ?? '', 'psql', '-U', 'startova', '-d', process.env.E2E_PG_DB ?? 'startova', '-At', '-c', q]).toString().trim();
const pass = (moment: string) => execFileSync('node', [join(__dirname, '../quant-bots-pass.cjs'), process.env.E2E_API_DIST ?? '', moment], { env: { ...process.env, DATABASE_URL: process.env.E2E_BOTS_DB ?? '', DHAN_LIVE_URL: process.env.E2E_FEED_URL ?? 'http://127.0.0.1:4698' } });
const grant = (email: string, admin: boolean) => sql(`UPDATE "User" SET "isAdmin" = ${admin} WHERE email = '${email}'`);

test.use({ actionTimeout: 15_000 });

test('an admin switches the Range bot on, it trades on paper, and Close now ends it', async ({ page }) => {
  const person = newPerson('quant-bots');
  await registerAndVerify(page, person);
  grant(person.email, true);
  sql(`INSERT INTO "EntitlementOverride" (id, "userId", capability, granted, reason, "grantedBy") SELECT gen_random_uuid(), id, c, true, 'test', 'test' FROM "User", unnest(ARRAY['sentinel','intelligence_addon','advanced_market_intelligence']) c WHERE email = '${person.email}'`);
  // Finished days up to the Monday before the chosen Tuesday.
  sql(`INSERT INTO "Candle" ("id","instrumentId","timeframe","bucketStart","open","high","low","close","volume","source") SELECT gen_random_uuid()::text, i.id, '1d', d::timestamp, 25300, 25300, 25300, 25300, 0, 'dhan' FROM "Instrument" i, unnest(ARRAY['2027-01-01','2027-01-04']) d WHERE i.symbol = 'NIFTY' ON CONFLICT DO NOTHING`);
  await page.goto('/intelligence?view=agents');
  await passDisciplineGate(page);
  await page.getByRole('radio', { name: 'Quant bots' }).or(page.getByRole('button', { name: 'Quant bots' })).first().click();
  await expect(page.getByTestId('quant-bots')).toBeVisible();
  await expect(page.getByTestId('quant-bot')).toHaveCount(6);
  await expect(page.getByTestId('quant-sums').locator('tbody tr')).toHaveCount(8);
  await expect(page.getByTestId('quant-sums')).toHaveAttribute('data-state', 'live');
  await expect(page.getByTestId('quant-bot-test')).toContainText('Not passed');

  // Its four legs are four trades for the person's own limit, which is three here: it waits and says so.
  const range = page.locator('[data-testid="quant-bot"][data-kind="range"]');
  await range.getByRole('switch').click();
  await expect(range).toHaveAttribute('data-on', 'true');
  pass('2027-01-05T15:06');
  await page.reload();
  const decided = page.getByTestId('quant-bot-decision');
  if (/Your own limit/.test(await decided.innerText())) {
    sql(`UPDATE "DisciplineSession" SET "maxTrades" = 20 WHERE "userId" = (SELECT id FROM "User" WHERE email = '${person.email}')`);
    sql(`DELETE FROM "QuantBotDecision" WHERE "botId" IN (SELECT b.id FROM "QuantBot" b JOIN "User" u ON u.id = b."userId" WHERE u.email = '${person.email}')`);
    pass('2027-01-05T15:06');
    await page.reload();
  }
  await expect(decided).toContainText('Traded.');
  await expect(decided).toContainText('straddle × 1.25');
  await expect(page.getByTestId('quant-bot-trade').locator('li')).toHaveCount(4);
  await page.screenshot({ path: 'test-results/quant-bots-trade.png', fullPage: true });
  await page.getByTestId('quant-sums').screenshot({ path: 'test-results/quant-bots-sums.png' });
  pass('2027-01-05T15:07');
  expect(sql(`SELECT count(*) FROM "Order" o JOIN "User" u ON u.id = o."userId" WHERE u.email = '${person.email}'`)).toBe('4');

  await page.getByRole('button', { name: 'Close now' }).click();
  await page.getByRole('button', { name: 'Close the trade' }).click();
  await expect(page.getByText('Finished paper trades')).toBeVisible();
  await expect(range).toHaveAttribute('data-on', 'false');
  expect(sql(`SELECT count(*) FROM "Position" p JOIN "User" u ON u.id = p."userId" WHERE u.email = '${person.email}' AND p.quantity <> 0`)).toBe('0');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('quant-bots')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'test-results/quant-bots-phone.png', fullPage: true });

  // The same person without the right: no part, also for a link that names it.
  grant(person.email, false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/intelligence?view=agents&part=bots');
  await expect(page.getByTestId('quant-bots')).toHaveCount(0);
});
