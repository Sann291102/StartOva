import { expect, test, type Page } from '@playwright/test';

/**
 * How Tara's star behaves on the real chart engine: `/dev/chart-harness`, fixed TEST
 * DATA bars, no API and no account. What she is asked, and what she answers, is in
 * `tara-star.spec.ts`.
 *
 * The rule behind all of it: the finished drawing is on the chart at once, and the
 * motion only uncovers it. So the last picture has to be the still one, to the pixel.
 */
const chart = (page: Page) => page.locator('[data-chart-engine="vela"]');
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const plays = async (page: Page) => Number((await chart(page).getAttribute('data-tara-plays')) ?? 0);

async function open(page: Page) {
  await page.goto('/dev/chart-harness');
  await expect(chart(page).locator('canvas').first()).toBeVisible();
  // The chart is on the page before it has painted its bars.
  await page.waitForTimeout(1200);
}

test('she draws, leaves, and the last picture is the still one', async ({ page }) => {
  await open(page);
  await press(page, 'Show level + line');
  await expect(chart(page)).toHaveAttribute('data-tara', 'drawing');
  const during = await chart(page).screenshot();
  await expect(chart(page)).toHaveAttribute('data-tara', 'still', { timeout: 12_000 });
  await page.mouse.move(5, 5);
  await page.waitForTimeout(200);
  const after = await chart(page).screenshot();
  expect(after.equals(during)).toBe(false);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await press(page, 'Show level + line');
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  expect(await plays(page), 'less motion is no motion').toBe(0);
  expect((await chart(page).screenshot()).equals(after), 'the same picture, pixel for pixel').toBe(true);
});

test('a new price does not start her again', async ({ page }) => {
  await open(page);
  await press(page, 'Show level + line');
  await press(page, 'New price');
  await expect(chart(page), 'nor does it stop her').toHaveAttribute('data-tara', 'drawing');
  await expect(chart(page)).toHaveAttribute('data-tara', 'still', { timeout: 12_000 });
  await press(page, 'New price');
  await page.waitForTimeout(300);
  await expect(chart(page)).toHaveAttribute('data-tara', 'still');
  expect(await plays(page)).toBe(1);
});

for (const [what, act] of [
  ['a press', async (page: Page) => { await chart(page).click({ position: { x: 400, y: 200 } }); }],
  ['a scroll', async (page: Page) => { await chart(page).hover(); await page.mouse.wheel(0, 120); }],
  ['Escape', async (page: Page) => { await page.keyboard.press('Escape'); }],
] as const) {
  test(`${what} finishes the drawing at once`, async ({ page }) => {
    await open(page);
    await press(page, 'Show level + line');
    await expect(chart(page)).toHaveAttribute('data-tara', 'drawing');
    await act(page);
    await expect(chart(page)).toHaveAttribute('data-tara', 'still', { timeout: 500 });
  });
}

test('moving the mouse over the chart does not disturb her', async ({ page }) => {
  await open(page);
  await press(page, 'Show level + line');
  await chart(page).hover();
  await page.mouse.move(500, 300);
  await expect(chart(page)).toHaveAttribute('data-tara', 'drawing');
});

test('every indicator she can name switches on in the chart library', async ({ page }) => {
  await open(page);
  await press(page, 'Try every indicator');
  const tried = page.getByTestId('tried').locator('li');
  await expect(tried.first()).toBeVisible({ timeout: 60_000 });
  const rows = await tried.allInnerTexts();
  expect(rows.length).toBeGreaterThan(30);
  expect(rows.filter((r) => !/ \| on \| /.test(r))).toEqual([]);
  // These are painted by a layer of the library and have no line to read.
  const unread = rows.filter((r) => /\| $|\|$/.test(r.trimEnd() + '|') && !/=/.test(r)).map((r) => r.split(' | ')[0]);
  expect(unread.sort()).toEqual(['volume', 'vpvr', 'zigzag']);
});
