import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, grantPlan, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Task 4C (Learning v2 screens), against a RUNNING isolated stack with
 * nothing stubbed: the real `/learning/v2` API, its quiz engine and grading.
 *
 *   - The Learning home shows the beginner, intermediate and advanced tracks.
 *   - A lesson shows its objectives and an illustration that is labelled as
 *     one (synthetic, no price axis), never as market data.
 *   - A quiz is answered through the screen; every answer gets the server's
 *     verdict and explanation, and the summary shows a score.
 *   - Taking the quiz again produces a different set of questions.
 *   - The progress page shows the attempt and the accuracy the server counted.
 *   - An advanced lesson is locked for a free account, the server refuses it
 *     too, and it opens once the account has Intelligence.
 *
 * The journey answers by picking the first option or typing 1, so its score
 * is whatever the server graded; it asserts the grading's shape, not a score.
 */

/** Answer the visible question through the UI and wait for the server's feedback. */
async function answerCurrent(page: Page) {
  const card = page.getByTestId('quiz-question');
  await expect(card).toBeVisible();
  const format = await card.getAttribute('data-format');
  if (format === 'numeric') {
    await card.getByTestId('quiz-number').fill('1');
  } else if (format !== 'ordering') {
    await card.getByTestId('quiz-option').first().click();
  }
  await card.getByTestId('quiz-submit').click();
  const feedback = card.getByTestId('quiz-feedback');
  await expect(feedback).toBeVisible();
  const correct = await feedback.getAttribute('data-correct');
  expect(['true', 'false']).toContain(correct);
  // A wrong answer is explained; the explanation is real text, not a placeholder.
  await expect(feedback).not.toContainText(/undefined|NaN|null/);
  return { format, correct: correct === 'true' };
}

/** Take one whole quiz; returns the prompts in the order they were shown. */
async function takeQuiz(page: Page): Promise<{ prompts: string[]; formats: Set<string> }> {
  const prompts: string[] = [];
  const formats = new Set<string>();
  const total = await page.getByTestId('quiz-progress').getByRole('button').count();
  expect(total).toBeGreaterThanOrEqual(4);
  for (let i = 0; i < total; i += 1) {
    prompts.push((await page.getByTestId('quiz-prompt').innerText()).trim());
    const { format } = await answerCurrent(page);
    if (format) formats.add(format);
    if (i < total - 1) await page.getByTestId('quiz-next').click();
  }
  await page.getByTestId('quiz-finish').click();
  return { prompts, formats };
}

test('Learning v2: tracks, illustrated lesson, adaptive quiz, progress and the premium lock', async ({ page }) => {
  test.setTimeout(420_000);
  await registerAndVerify(page, newPerson('learning'));
  const token = await accessToken(page);
  const auth = { Authorization: `Bearer ${token}` };

  // Home: three tracks; the beginner lessons are open, the advanced ones locked for a free account.
  await page.goto('/learning');
  await passDisciplineGate(page);
  for (const track of ['beginner', 'intermediate', 'advanced']) {
    await expect(page.getByTestId(`learning-track-${track}`)).toBeVisible({ timeout: 90_000 });
  }
  await expect(page.getByTestId('learning-lesson-support-resistance')).toHaveAttribute('data-locked', 'false');
  await expect(page.getByTestId('learning-lesson-order-blocks')).toHaveAttribute('data-locked', 'true');
  await expect(page.getByTestId('learning-progress-strip')).toBeVisible();

  // Lesson: objectives and a labelled synthetic illustration.
  await page.getByTestId('learning-lesson-support-resistance').click();
  await expect(page).toHaveURL(/\/learning\/lessons\/support-resistance$/, { timeout: 60_000 });
  await expect(page.getByTestId('lesson-title')).toContainText(/support/i, { timeout: 60_000 });
  await expect(page.getByTestId('lesson-objectives').locator('li').first()).toBeVisible();
  const chart = page.getByTestId('illustration-chart').first();
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAttribute('data-synthetic', 'true');
  await expect(chart.locator('svg text').first()).toHaveText('Illustration');
  await expect(chart.locator('figcaption')).not.toBeEmpty();

  // Quiz 1, answered through the screen.
  await page.getByTestId('lesson-start-quiz').click();
  await expect(page).toHaveURL(/\/learning\/lessons\/support-resistance\/quiz/);
  await page.getByTestId('quiz-start').click();
  await expect(page).toHaveURL(/[?&]attempt=[0-9a-f-]{36}/, { timeout: 60_000 });
  const first = await takeQuiz(page);
  await expect(page.getByTestId('quiz-summary')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('quiz-score')).toContainText('%');
  expect(first.formats.size, [...first.formats].join(',')).toBeGreaterThanOrEqual(2);

  // Quiz 2: the server builds a different set of questions.
  await page.getByTestId('quiz-again').click();
  await expect(page.getByTestId('quiz-question')).toBeVisible({ timeout: 60_000 });
  const second = await takeQuiz(page);
  await expect(page.getByTestId('quiz-summary')).toBeVisible({ timeout: 60_000 });
  const repeated = second.prompts.filter((p) => first.prompts.includes(p));
  expect(second.prompts.join('\n')).not.toBe(first.prompts.join('\n'));
  expect(repeated.length, `repeated prompts: ${repeated.join(' | ')}`).toBeLessThan(second.prompts.length);

  // Progress: the two attempts and the accuracy the server counted.
  const analytics = (await (await page.request.get(`${API}/learning/v2/analytics`, { headers: auth })).json()) as {
    attempts: number;
    answered: number;
    accuracy: number | null;
  };
  expect(analytics.attempts).toBe(2);
  expect(analytics.answered).toBe(first.prompts.length + second.prompts.length);
  await page.goto('/learning/progress');
  await expect(page.getByTestId('progress-stats')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('stat-attempts')).toContainText('2');
  if (analytics.accuracy !== null) {
    await expect(page.getByTestId('stat-accuracy')).toContainText(`${Math.round(analytics.accuracy * 100)}%`);
  }
  await expect(page.getByTestId('progress-lessons')).toContainText(/support/i);

  // Premium lock: the screen and the server agree, then Intelligence opens it.
  expect((await page.request.get(`${API}/learning/v2/lessons/order-blocks`, { headers: auth })).status()).toBe(403);
  await page.goto('/learning/lessons/order-blocks');
  await expect(page.getByTestId('lesson-locked')).toBeVisible({ timeout: 60_000 });
  await grantPlan(page.request, token, 'intelligence');
  expect((await page.request.get(`${API}/learning/v2/lessons/order-blocks`, { headers: auth })).status()).toBe(200);
  await page.reload();
  await expect(page.getByTestId('lesson-title')).toContainText(/order block/i, { timeout: 60_000 });
  await expect(page.getByTestId('lesson-locked')).toHaveCount(0);

  // The old course library is still reachable.
  await page.goto('/learning/library');
  await expect(page).toHaveURL(/\/learning\/library$/);
});
