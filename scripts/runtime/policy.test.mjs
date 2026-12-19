import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKOFF_MAX_MS,
  CRASH_LOOP_PAUSE_MS,
  inMarketHours,
  restartDelay,
  shouldRestartForSilence,
} from './policy.mjs';

const at = (iso) => Date.parse(iso);

test('market hours are 08:45-15:40 IST on weekdays only', () => {
  assert.equal(inMarketHours(at('2026-12-17T03:00:00Z')), false); // Thu 08:30 IST
  assert.equal(inMarketHours(at('2026-12-17T03:30:00Z')), true); // Thu 09:00 IST
  assert.equal(inMarketHours(at('2026-12-17T10:05:00Z')), true); // Thu 15:35 IST
  assert.equal(inMarketHours(at('2026-12-17T10:15:00Z')), false); // Thu 15:45 IST
  assert.equal(inMarketHours(at('2026-12-19T05:00:00Z')), false); // Saturday
});

test('backoff doubles from 2 s and caps at 60 s', () => {
  const now = at('2026-12-17T12:00:00Z');
  assert.equal(restartDelay([], 1_000, 0, now).delayMs, 2_000);
  assert.equal(restartDelay([], 1_000, 1, now).delayMs, 4_000);
  assert.equal(restartDelay([], 1_000, 10, now).delayMs, BACKOFF_MAX_MS);
});

test('a process that stayed up five minutes starts the ladder again', () => {
  const now = at('2026-12-17T12:00:00Z');
  const r = restartDelay([], 6 * 60_000, 7, now);
  assert.equal(r.delayMs, 2_000);
  assert.equal(r.attempt, 1);
});

test('five crashes in ten minutes is a crash loop: pause five minutes', () => {
  const now = at('2026-12-17T12:00:00Z');
  const crashes = [1, 2, 3, 4, 5].map((i) => now - i * 60_000);
  const r = restartDelay(crashes, 1_000, 3, now);
  assert.equal(r.crashLooping, true);
  assert.equal(r.delayMs, CRASH_LOOP_PAUSE_MS);
});

test('old crashes outside the window do not count', () => {
  const now = at('2026-12-17T12:00:00Z');
  const crashes = [1, 2, 3, 4, 5].map((i) => now - (20 + i) * 60_000);
  assert.equal(restartDelay(crashes, 1_000, 0, now).crashLooping, false);
});

test('silence restarts after 3 min off-hours and 5 min in market hours', () => {
  const offHours = at('2026-12-17T12:00:00Z'); // 17:30 IST
  assert.equal(shouldRestartForSilence(offHours - 150_000, 0, offHours), false);
  assert.equal(shouldRestartForSilence(offHours - 200_000, 0, offHours), true);
  const market = at('2026-12-17T06:00:00Z'); // 11:30 IST
  assert.equal(shouldRestartForSilence(market - 200_000, 0, market), false);
  assert.equal(shouldRestartForSilence(market - 310_000, 0, market), true);
});

test('a process that never answered gets a boot allowance first', () => {
  const now = at('2026-12-17T12:00:00Z');
  assert.equal(shouldRestartForSilence(null, now - 4 * 60_000, now), false);
  assert.equal(shouldRestartForSilence(null, now - 6 * 60_000, now), true);
});
