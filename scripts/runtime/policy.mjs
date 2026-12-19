/**
 * The StartOva runtime supervisor's decisions, as pure functions.
 *
 * Kept apart from the process plumbing in `supervisor.mjs` so every rule that
 * decides whether a trading process is restarted can be tested without
 * starting anything (`node --test scripts/runtime/policy.test.mjs`).
 *
 * The rules, in one place:
 *
 *  1. A process that EXITS is restarted, with exponential backoff
 *     (2 s, 4 s, ... capped at 60 s), reset once it has stayed up 5 minutes.
 *  2. A process that crashes 5 times inside 10 minutes is CRASH-LOOPING: it
 *     waits 5 minutes before the next attempt and the status says so. A crash
 *     loop against Dhan or the database is worse than an outage.
 *  3. A process that is running but does not ANSWER its health URL is
 *     restarted only after a sustained silence: 3 minutes normally, 5 minutes
 *     during market hours (08:45-15:40 IST), because a restart in market hours
 *     costs a scan cycle and drops in-memory state.
 *  4. "Answering" is enough. A service that answers with a degraded verdict
 *     (the bridge with a dead Dhan token, say) is NOT restarted: a restart
 *     cannot fix a credential, and the bridge already waits for a new token.
 */

export const BACKOFF_START_MS = 2_000;
export const BACKOFF_MAX_MS = 60_000;
export const STABLE_AFTER_MS = 5 * 60_000;
export const CRASH_WINDOW_MS = 10 * 60_000;
export const CRASH_LIMIT = 5;
export const CRASH_LOOP_PAUSE_MS = 5 * 60_000;
export const SILENCE_LIMIT_MS = 3 * 60_000;
export const SILENCE_LIMIT_MARKET_MS = 5 * 60_000;

/** Minute of the day in IST (UTC+05:30, no DST). */
export function istMinuteOfDay(now = Date.now()) {
  const d = new Date(now + 330 * 60_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** Weekday in IST, 0 = Sunday. */
export function istWeekday(now = Date.now()) {
  return new Date(now + 330 * 60_000).getUTCDay();
}

/**
 * The window in which restarts are most expensive: 08:45-15:40 IST on a
 * weekday. Holidays are not known here; treating one as a market day only
 * makes the supervisor slightly more patient, never less safe.
 */
export function inMarketHours(now = Date.now()) {
  const wd = istWeekday(now);
  if (wd === 0 || wd === 6) return false;
  const m = istMinuteOfDay(now);
  return m >= 8 * 60 + 45 && m <= 15 * 60 + 40;
}

/**
 * How long to wait before restarting after an exit.
 * @param {number[]} recentCrashes timestamps of earlier exits (ms)
 * @param {number} upMs how long the process ran before this exit
 * @param {number} attempt consecutive quick exits so far (0-based)
 */
export function restartDelay(recentCrashes, upMs, attempt, now = Date.now()) {
  const inWindow = recentCrashes.filter((t) => now - t <= CRASH_WINDOW_MS);
  if (inWindow.length >= CRASH_LIMIT) return { delayMs: CRASH_LOOP_PAUSE_MS, crashLooping: true, attempt };
  const next = upMs >= STABLE_AFTER_MS ? 0 : attempt;
  const delayMs = Math.min(BACKOFF_MAX_MS, BACKOFF_START_MS * 2 ** next);
  return { delayMs, crashLooping: false, attempt: next + 1 };
}

/**
 * Should a running-but-silent process be restarted?
 * @param {number|null} lastAnsweredAt when it last answered its health URL
 * @param {number} startedAt when this instance was spawned
 */
export function shouldRestartForSilence(lastAnsweredAt, startedAt, now = Date.now()) {
  const limit = inMarketHours(now) ? SILENCE_LIMIT_MARKET_MS : SILENCE_LIMIT_MS;
  // A process that has never answered gets the same allowance from its start,
  // plus a fixed boot allowance (the bridge downloads the scrip master).
  const since = lastAnsweredAt ?? startedAt + 2 * 60_000;
  return now - since > limit;
}
