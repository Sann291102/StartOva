/** Why a model did not answer, in the few kinds a person can do something about. */
export type ModelFailure = 'key_refused' | 'no_credit' | 'no_model' | 'busy' | 'slow' | 'rejected' | 'down';

/** The status stays in the message: the retry rules of `ProviderManager` read it there. */
export class ModelCallError extends Error {
  constructor(message: string, readonly failure: ModelFailure, readonly status?: number) {
    super(message);
    this.name = 'ModelCallError';
  }
}

/** Some companies repeat a part of the key in their answer. It must not reach a log. */
const KEY = /(?:(?<![a-z0-9])|%20|\\n)(?:sk|xai|nvapi)-[\w*.-]{6,}/gi;
const MOST = 400;

/**
 * Made from what the company answered. By status first, then by its own code.
 * Words are read in the two cases where nothing else tells: an empty balance at
 * Claude and a wrong key at Grok both come as an ordinary bad request.
 */
export function modelCallError(provider: string, status: number, body: string): ModelCallError {
  return new ModelCallError(`${provider} completion failed: ${status} ${body.replace(KEY, '[key]').slice(0, MOST)}`, kind(status, body), status);
}

/** A request that never left. What the error says is left out: for a broken header it repeats the key. */
export function unreachable(provider: string, err: unknown): ModelCallError {
  const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return new ModelCallError(`${provider} completion failed: fetch failed${typeof code === 'string' ? ` (${code})` : ''}`, 'down');
}

function kind(status: number, body: string): ModelFailure {
  const { code = '', type = '' } = named(body);
  if (status === 402 || /insufficient_quota|billing_error|credit_balance|spend_limit|usage_limit_exceeded/.test(`${code} ${type}`)) return 'no_credit';
  if (status === 401 || status === 403) return 'key_refused';
  if (status === 404) return 'no_model';
  if (status === 429 || status === 503 || status === 529) return 'busy';
  if (status === 400) return /credit balance is too low/i.test(body) ? 'no_credit' : /incorrect api key/i.test(body) ? 'key_refused' : 'rejected';
  return status >= 500 ? 'down' : 'rejected';
}

function named(body: string): { code?: string; type?: string } {
  try {
    const error = (JSON.parse(body) as { error?: unknown }).error;
    return error && typeof error === 'object' ? (error as { code?: string; type?: string }) : {};
  } catch {
    return {};
  }
}

export function failureOf(err: unknown): ModelFailure {
  if (err instanceof ModelCallError) return err.failure;
  return /timed out|timeout|abort/i.test(err instanceof Error ? `${err.name} ${err.message}` : String(err)) ? 'slow' : 'down';
}
