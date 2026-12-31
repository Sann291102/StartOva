import { ApiError } from '../api';

/**
 * Why there is no answer. Only one of these is a lost connection: a part of the server that
 * is not running, a sign-out and a used-up day are each said as what they are, because the
 * person does something different about each.
 */
export type Fault = 'quota' | 'unreachable' | 'no-ai' | 'signed-out' | 'busy';

export function faultOf(err: unknown): Fault {
  // `fetch` itself failed, or the proxy had nobody behind it.
  if (!(err instanceof ApiError) || err.upstreamUnreachable) return 'unreachable';
  if (err.status === 401) return 'signed-out';
  if (err.status === 429) return err.code === 'ai_quota_exhausted' ? 'quota' : 'busy';
  return 'no-ai';
}

export const FAULT_WORDS: Record<Exclude<Fault, 'quota'>, string> = {
  unreachable: 'I could not reach the server, so I have no answer. I can still open screens, stocks and contracts when you name them.',
  'no-ai': 'I am connected, but the AI part that reads free sentences is not answering, so I could not work this one out. Everything else still works: say “draw support and resistance”, “draw the setup” or “open the option chain”.',
  'signed-out': 'You are signed out, so I cannot ask the server. Sign in again, then ask me once more.',
  busy: 'Too many requests in a short window. Please wait a moment and try again.',
};

/** The line under her name. */
export const statusWords = (fault: Fault | undefined): string => (fault === 'unreachable' ? 'Not connected' : fault === 'no-ai' ? 'Online, AI is not answering' : 'Online');
