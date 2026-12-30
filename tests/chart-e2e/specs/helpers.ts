import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

/** Fictional, per-run account. example.com only, isolated database only. */
export function newPerson(tag: string) {
  const id = randomUUID().slice(0, 8);
  return {
    firstName: 'E2E',
    lastName: tag,
    email: `e2e-${tag}-${id}@example.com`,
    password: `E2e-${id}-pw9`,
  };
}

/**
 * Is there a live candle route to draw on?
 *
 * The journeys below need real bars, so an unreachable API or an upstream
 * that is refusing is an environment fact, not a product failure. Returns the
 * bar count so a test can also say the chart and the API agree about it.
 */
export async function liveBars(
  request: APIRequestContext,
  symbol = 'BTCUSDT',
): Promise<{ ok: boolean; count: number; low: number; high: number }> {
  try {
    const res = await request.get(`/api/crypto/candles/${symbol}?interval=15m&limit=1000`);
    if (!res.ok()) return { ok: false, count: 0, low: 0, high: 0 };
    const body = (await res.json()) as { candles?: Array<{ low: number; high: number }> };
    const candles = body.candles ?? [];
    if (candles.length === 0) return { ok: false, count: 0, low: 0, high: 0 };
    return {
      ok: true,
      count: candles.length,
      low: Math.min(...candles.map((c) => Number(c.low))),
      high: Math.max(...candles.map((c) => Number(c.high))),
    };
  } catch {
    return { ok: false, count: 0, low: 0, high: 0 };
  }
}

/** Sign up and verify, the way `tests/billing-e2e` does. */
export async function register(page: Page, person: ReturnType<typeof newPerson>) {
  await page.goto('/?auth=signup#auth');
  const form = page.locator('form').filter({ has: page.getByText('Confirm password') });
  await form.getByLabel('First name').fill(person.firstName);
  await form.getByLabel('Last name').fill(person.lastName);
  await form.getByLabel('Email address').fill(person.email);
  await form.getByLabel('Password', { exact: true }).fill(person.password);
  await form.getByLabel('Confirm password').fill(person.password);
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: 'Create account' }).click();

  /**
   * The signup throttle is a FEATURE, and a suite that runs nine journeys
   * back to back trips it on the last ones.
   *
   * It would be easy to raise the limit for the test stack, and wrong: the
   * throttle is the behaviour, and a suite that only passes with it turned
   * down has stopped testing the app that ships. So a throttled signup is
   * reported the way an unreachable candle feed already is — blocked by the
   * environment, never as a product failure and never as a pass. Space the
   * runs out, or run a single spec, to see those journeys execute.
   */
  const throttled = page.getByText(/too many/i);
  const landed = expect(page).toHaveURL(/\/verify-email\?sent=1/).then(() => 'ok' as const);
  const refused = throttled.waitFor({ state: 'visible' }).then(() => 'throttled' as const);
  const outcome = await Promise.race([landed, refused]).catch(() => 'ok' as const);
  if (outcome === 'throttled') {
    test.skip(true, 'blocked by environment: signup is rate-limited after the earlier journeys in this run');
  }
  await expect(page).toHaveURL(/\/verify-email\?sent=1/);

  // With no mail provider configured the API hands the link back and the page
  // shows it; that is the same token a real email would carry.
  const link = page.getByRole('link', { name: /verification link/i });
  await expect(link).toBeVisible();
  await link.click();
}

/**
 * The workspace can open a "Your trading rules" discipline modal on
 * first entry. Existing behaviour, nothing to do with charts; fill it the way
 * a user would so it is not covering the chart under test.
 */
export async function passDisciplineGate(page: Page) {
  const dialog = page.getByText('Your trading rules');
  // `isVisible` does not wait, and the window comes a moment after the page.
  if (await dialog.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) {
    // The window opens with usual rules filled in.
    await page.getByRole('button', { name: 'Save my rules' }).click();
    await expect(dialog).toBeHidden();
  }
}

/**
 * Open Tara's panel and leave it open, without asking her anything.
 *
 * Separate from `askTara` because the chart-context line is rendered by the
 * panel itself and must be right BEFORE a command is typed — that is the
 * whole point of it. Reading it only after an utterance would test the line
 * on a chart the utterance may already have changed.
 */
export async function openTara(page: Page) {
  const box = page.getByRole('textbox', { name: 'Message Tara' });
  if (!(await box.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: 'Ask Tara' }).last().click();
  }
  await expect(box).toBeVisible();
}

/**
 * The one line that says which chart Tara is reading.
 *
 * Read off the page rather than out of the store: a store value the panel
 * does not render is exactly the defect this line exists to rule out.
 */
export async function chartLine(page: Page): Promise<string> {
  await openTara(page);
  const label = page.getByText('Chart Tara is reading:');
  await expect(label).toBeAttached();
  // The label and the sentence are siblings in the same row.
  const row = label.locator('xpath=..');
  return (await row.innerText()).replace(/^Chart Tara is reading:\s*/, '').replace(/\s+/g, ' ').trim();
}

/** Open Tara and send one utterance. */
export async function askTara(page: Page, text: string) {
  const box = page.getByRole('textbox', { name: 'Message Tara' });
  if (!(await box.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: 'Ask Tara' }).last().click();
  }
  await box.click();
  await box.fill(text);
  await box.press('Enter');
}

/**
 * Everything on the page as one string, Tara's panel included.
 *
 * The whole body rather than a located panel: the assistant markup carries
 * no stable test hook, and an ancestor-walk up from the message box is a
 * selector that silently returns the wrong element when the nesting changes
 * — a test that then goes green for the wrong reason. The assertions here
 * are specific enough ("6 levels — ", "✓ Mark support and resistance") that
 * the surrounding page cannot satisfy them by accident.
 */
export async function taraTranscript(page: Page): Promise<string> {
  // Her steps stand folded under an answer. Opened, they are part of what is read.
  await page.locator('[aria-live="polite"] details').evaluateAll((all) => all.forEach((d) => { (d as HTMLDetailsElement).open = true; }));
  return (await page.locator('body').innerText()).replace(/\s+/g, ' ');
}

/**
 * Wait for the VERIFIED trace, not merely for Tara to have spoken.
 *
 * `verifyPlan` re-reads the workspace 350ms after a plan runs and rewrites
 * each step with what it observed, so a test that asserts as soon as the
 * reply appears is reading the trace in the window before any tick has been
 * written. That is how the first version of this suite reported a neutral
 * dot for a step the browser shows as a tick: a race, not a defect, and a
 * race that would have made every assertion about the verifier worthless.
 */
export async function settledAnswer(page: Page, verifiedStep: RegExp, refusals: RegExp): Promise<string> {
  await expect
    .poll(async () => await taraTranscript(page), { timeout: 30_000 })
    .toMatch(new RegExp(`${verifiedStep.source}|${refusals.source}`, 'i'));
  // Her words come after the picture.
  await expect(page.getByTestId('tara-doing')).toHaveCount(0, { timeout: 15_000 });
  return taraTranscript(page);
}
