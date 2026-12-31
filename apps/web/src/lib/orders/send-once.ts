// Not from `payments`: that file loads the script of Stripe on every page that reads it.
import { newAttemptKey } from '@/lib/attempt-key';

/** How long an order without an answer is remembered. Later than this, the same order is meant as a new one. */
const REMEMBER_MS = 5 * 60_000;

/** The orders of this page that got no good answer yet, by what they ask for. */
const unanswered = new Map<string, { key: string; at: number }>();

/**
 * Sends one order with a key of its own. When no answer arrives, nobody knows
 * whether it was placed; the same order sent again then carries the same key, and
 * the server gives back the first one instead of placing a second.
 *
 * A refusal keeps the key too: "too many requests" says nothing about whether the
 * attempt before it arrived. Only an answer ends it.
 */
export async function sendOnce<T>(what: readonly unknown[], send: (idempotencyKey: string) => Promise<T>): Promise<T> {
  const name = JSON.stringify(what);
  const before = unanswered.get(name);
  const key = before && Date.now() - before.at < REMEMBER_MS ? before.key : newAttemptKey();
  try {
    const answer = await send(key);
    unanswered.delete(name);
    return answer;
  } catch (err) {
    unanswered.set(name, { key, at: Date.now() });
    throw err;
  }
}
