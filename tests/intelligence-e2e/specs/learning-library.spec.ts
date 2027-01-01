import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The older courses and the strategies (boards "Learning-Library", "Course",
 * "Course-Lesson", "Learning-Strategies", "Strategy", "Strategy-Apply"), against a
 * RUNNING isolated stack. The courses come from the service behind the API and the
 * articles from the content library; without either the pages say so, and that is
 * what is checked then.
 */
interface Courses { courses: { id: string; name: string; free: boolean; locked: boolean; lessonCount: number; lessons: { id: string; title: string; conceptId: string }[]; progress: { completed: number; total: number } }[] }

test('an older course: its lessons, done once, stay done; a locked one says what it needs', async ({ page }) => {
  test.setTimeout(240_000);
  await registerAndVerify(page, newPerson('library'));
  const auth = { headers: { Authorization: `Bearer ${await accessToken(page)}` } };
  const res = await page.request.get(`${API}/learning/courses`, auth);

  await page.goto('/learning/library');
  await passDisciplineGate(page);
  if (!res.ok()) {
    await expect(page.getByRole('status').filter({ hasText: 'The older courses cannot be loaded right now. Your progress there is kept.' })).toBeVisible({ timeout: 60_000 });
    return;
  }
  const { courses } = (await res.json()) as Courses;
  for (const c of courses) await expect(page.getByTestId(`course-${c.id}`)).toHaveAttribute('data-locked', String(c.locked), { timeout: 60_000 });
  const olderEmpty = courses.every((c) => c.lessonCount === 0);
  if (olderEmpty) {
    await expect(page.getByTestId('library-empty').or(page.getByTestId('library-v2'))).toBeVisible({ timeout: 60_000 });
  } else {
    await expect(page.getByTestId('library-empty')).toHaveCount(0);
  }

  const closed = courses.find((c) => c.locked);
  if (closed) {
    await page.goto(`/learning/${closed.id}`);
    await expect(page.getByTestId('course-locked')).toContainText('StartOva Intelligence', { timeout: 60_000 });
    if (closed.lessons[0]) expect((await page.request.get(`${API}/learning/lessons/${encodeURIComponent(closed.lessons[0].id)}`, auth)).status()).toBe(403);
  }

  const open = courses.find((c) => !c.locked && c.lessons.length > 1);
  test.skip(!open, 'No open course with lessons on this stack.');
  await page.goto('/learning/library');
  await page.getByRole('searchbox', { name: 'Search the library' }).fill(open!.lessons[0].title);
  await page.getByRole('region', { name: 'Lessons' }).getByRole('link', { name: open!.lessons[0].title }).first().click();
  const lesson = page.getByTestId('course-lesson');
  await expect(lesson.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
  await lesson.getByRole('button', { name: 'Flash cards' }).click();
  await expect(lesson.getByRole('region', { name: 'Flash cards' })).toBeVisible();
  await lesson.getByLabel('A question about this lesson').fill('What is this lesson about?');
  await lesson.getByLabel('A question about this lesson').press('Enter');
  await expect(lesson.getByTestId('lesson-helper').locator('[aria-live] p')).not.toBeEmpty({ timeout: 60_000 });
  await lesson.getByRole('button', { name: 'Mark as done' }).click();
  await expect(lesson.getByRole('button', { name: 'Done', exact: true })).toBeDisabled();
  await page.goto(`/learning/${open!.id}`);
  await expect(page.getByTestId('course')).toContainText('You have finished 1.', { timeout: 60_000 });
  await expect(page.getByTestId('course').getByRole('link', { name: 'Continue lesson 2' })).toBeVisible();
  await page.goto('/learning/library');
  await expect(page.getByRole('region', { name: 'Continue' })).toContainText(open!.name, { timeout: 60_000 });
});

test('a strategy is explained and can be drawn, and is never ordered', async ({ page }) => {
  test.setTimeout(180_000);
  await registerAndVerify(page, newPerson('strategies'));
  await page.goto('/learning/strategies');
  await passDisciplineGate(page);
  const draw = page.getByRole('button', { name: /^Draw it on a chart: / }).first();
  await expect(draw.or(page.getByTestId('strategies-empty'))).toBeVisible({ timeout: 60_000 });
  test.skip(await page.getByTestId('strategies-empty').isVisible(), 'This website was built without the content library.');
  const name = /^Draw it on a chart: (.*)$/.exec((await draw.getAttribute('aria-label'))!)![1];
  await page.goto(`/learning/strategies?kind=directional`);
  await expect(page.getByRole('group', { name: 'Kind' }).getByRole('button', { pressed: true })).toHaveText('One part', { timeout: 60_000 });
  await page.getByRole('group', { name: 'Kind' }).getByRole('button', { name: 'All' }).click();

  const tile = page.locator('div').filter({ has: page.getByText(name, { exact: true }) }).last();
  await tile.locator('xpath=ancestor-or-self::*[a][1]').getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1, name })).toHaveCount(1, { timeout: 60_000 });
  await expect(page.getByTestId('strategy-article')).toContainText('not advice for you');
  await page.getByRole('button', { name: 'Draw it on a chart' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('It places no order');
  const go = dialog.getByRole('button', { name: 'Draw it', exact: true });
  await expect(go.and(page.locator(':enabled')).or(dialog.getByTestId('expiries-unavailable'))).toBeVisible({ timeout: 60_000 });
  if (await go.isEnabled()) {
    await go.click();
    await expect(page).toHaveURL(/\/trade\?symbol=NIFTY&expiry=\d{4}-\d{2}-\d{2}&strategy=/);
    await expect(page.getByTestId('trade-strategy')).toContainText('Nothing is ordered or prepared.', { timeout: 60_000 });
  }
});
