import { expect, test } from '@playwright/test';
import { chooseSystem, middle, roster, signIn } from './helpers';

/**
 * "Who talks to whom" may only say what the API measured.
 *
 * Each assertion compares the page with the server's own roster, read through
 * the same proxy, so the journey holds on any isolated database: an empty one,
 * one with copied telemetry, or one where Sentinel reports.
 */

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

for (const system of ['sentinel', 'autonomous']) {
  test(`${system}: every registered agent can be put in the middle`, async ({ page }) => {
    const agents = await roster(page, system);
    await page.goto('/ai');
    await chooseSystem(page, system);
    await expect(middle(page).locator('option')).toHaveCount(agents.length);
    expect((await middle(page).locator('option').allInnerTexts()).sort()).toEqual(agents.map((a) => a.label).sort());
  });
}

test('an agent that reported nothing is drawn unmeasured, never idle, and nothing moves to it', async ({ page }) => {
  const agents = await roster(page, 'sentinel');
  await page.goto('/ai');
  const picked = page.getByTestId('picked-agent');
  for (const a of agents.filter((x) => x.lastSeen === null).slice(0, 4)) {
    await middle(page).selectOption(a.name);
    await expect(picked).toHaveAttribute('data-agent', a.name);
    await expect(picked).toContainText('Not measured');
    await expect(page.locator('[data-line][data-live="true"]')).toHaveCount(0);
  }
});

test('the card shows the agent that was chosen, and its history opens', async ({ page }) => {
  const agents = await roster(page, 'autonomous');
  test.skip(agents.length === 0, 'blocked: environment (no autonomous roster)');
  await page.goto('/ai?system=autonomous');
  const target = agents[0]!;
  await middle(page).selectOption(target.name);
  const card = page.getByTestId('picked-agent');
  await expect(card.getByRole('heading', { name: target.label })).toBeVisible();
  await card.getByRole('button', { name: 'Run history' }).click();
  await expect(page.getByRole('dialog', { name: `Run history, ${target.label}` })).toBeVisible();
});

test('no fabricated progress: the picture shows no percentage anywhere', async ({ page }) => {
  await page.goto('/ai');
  await expect(page.getByTestId('room')).toBeVisible();
  await expect(page.getByTestId('room')).not.toContainText('%');
});

test('layer-A agents hand their verdicts to the synthesis, not to the orchestrator', async ({ page }) => {
  const agents = await roster(page, 'sentinel');
  test.skip(!agents.some((a) => a.name === 'market-intelligence'), 'blocked: environment (no layer-A roster)');
  await page.goto('/ai?agent=market-intelligence');
  await expect(page.locator('[data-line="hub>si-synthesis"]')).toHaveCount(1);
  await expect(page.locator('[data-line="hub>orchestrator"]')).toHaveCount(0);
});
