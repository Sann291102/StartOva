import { ApiError } from '@/lib/api';

/** The server answered, and the answer is no. */
export class Refused extends Error {}

/** For an order that was sent again after a lost answer. The window stays open, because a person who wants a second one presses again. */
export const ARRIVED_BEFORE = 'Your order had arrived the first time, so no second one was placed.';

const sentence = (text: string) => {
  const t = text.trim().replace(/\s+—\s+/g, ', ');
  return /[.!?]$/.test(t) ? t : `${t}.`;
};

/** Why an action did not work, in one sentence. Without an answer nobody knows whether it arrived, and that is said. */
export function said(err: unknown): string {
  if (err instanceof Refused) return sentence(err.message);
  if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
    if (/^(?:reduce-only|No open position|No settled holding)/i.test(err.message)) return 'It is closed already, or smaller than it was. The list is being read again.';
    if (/an order in status/.test(err.message)) return 'The order is no longer waiting. The list is being read again.';
    return sentence(err.message);
  }
  return 'No answer arrived, so it is not known whether it worked. Look at the list before you try again.';
}
