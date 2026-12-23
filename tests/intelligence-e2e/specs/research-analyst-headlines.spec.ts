import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Research, Analyst: headlines with their source, and nothing StartOva worked
 * out from their words. Against a RUNNING isolated stack, nothing stubbed. The
 * news feed is the real one, so both honest outcomes are accepted: a list of
 * headlines, or a plain reason why there is none.
 */
test('the Analyst tab shows headlines without ratings, counts or targets', async ({ page, request }) => {
  await registerAndVerify(page, newPerson('analyst'));
  const token = await accessToken(page);
  const res = await request.get(`${API}/research/RELIANCE/analyst`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status()).toBe(200);
  const answer = (await res.json()) as { available: boolean; data?: Record<string, unknown> & { items: Record<string, unknown>[] } };
  if (answer.available) {
    expect(Object.keys(answer.data!).sort()).toEqual(['coverageNote', 'items', 'symbol']);
    for (const item of answer.data!.items) {
      expect(Object.keys(item).sort()).toEqual(['articleId', 'publishedAt', 'source', 'title', 'url']);
    }
  }

  await page.goto('/research?symbol=RELIANCE&section=analyst');
  await passDisciplineGate(page);
  await expect(page.getByTestId('analyst-headlines').or(page.getByText('Analyst research unavailable'))).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText('Target range')).toHaveCount(0);
  await expect(page.getByText('Price target:')).toHaveCount(0);
});
