import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { askBrain } from './brain';
import { streamChatTurn } from './chatClient';
import { FAULT_WORDS, faultOf, statusWords } from './faults';

vi.mock('../api', async (real) => ({ ...(await real<typeof import('../api')>()), getToken: () => 'test-token' }));

/** What services/api answers, always with the number of the request. */
const fromApi = (status: number, body: Record<string, unknown> = {}) => new Response(JSON.stringify({ statusCode: status, message: 'x', requestId: 'r1', ...body }), { status, headers: { 'content-type': 'application/json' } });
/** What Next answers when nothing listens behind its proxy. */
const fromProxy = () => new Response('Internal Server Error', { status: 500 });
const fetchGives = (answer: () => Response) => vi.stubGlobal('fetch', vi.fn(async () => answer()));
const down = () => vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('which fault it was', () => {
  it('31 December: the server answered that the assistant is not configured. That is not a lost connection.', async () => {
    fetchGives(() => fromApi(503, { message: 'assistant is not configured' }));
    expect(await askBrain('draw something', {})).toMatchObject({ plan: null, fault: 'no-ai' });
  });
  it('nothing answers, or only the proxy does: not connected', async () => {
    down();
    expect(await askBrain('x', {})).toMatchObject({ plan: null, fault: 'unreachable' });
    fetchGives(fromProxy);
    expect(await askBrain('x', {})).toMatchObject({ plan: null, fault: 'unreachable' });
  });
  it('the questions of the day are used: said in the server’s own words', async () => {
    fetchGives(() => fromApi(429, { code: 'ai_quota_exhausted', message: 'You have used today’s 5 AI requests.' }));
    expect(await askBrain('x', {})).toMatchObject({ fault: 'quota', says: 'You have used today’s 5 AI requests.' });
  });
  it('a plan is a plan', async () => {
    fetchGives(() => new Response(JSON.stringify({ goal: 'g', steps: [], needsAnalysis: true, unsupported: null, dropped: 0 }), { status: 201 }));
    expect(await askBrain('x', {})).toMatchObject({ plan: { goal: 'g', needsAnalysis: true }, fault: null });
  });
  it('tells a sign-out and a short rush apart too', () => {
    expect(faultOf(new ApiError('x', 401))).toBe('signed-out');
    expect(faultOf(new ApiError('x', 429))).toBe('busy');
    expect(faultOf(new ApiError('x', 502))).toBe('no-ai');
    expect(faultOf(new ApiError('x', 500, null, null, true))).toBe('unreachable');
  });
});

describe('the talk with the server', () => {
  const turn = () => streamChatTurn({ text: 'hello' }, {});
  it('knows whether the server was reached', async () => {
    down();
    expect(await turn()).toEqual({ status: 'unavailable', reached: false });
    fetchGives(fromProxy);
    expect(await turn()).toEqual({ status: 'unavailable', reached: false });
    fetchGives(() => fromApi(503));
    expect(await turn()).toEqual({ status: 'unavailable', reached: true });
    fetchGives(() => new Response('event: error\ndata: {"message":"Unable to process chat request right now."}\n\n', { status: 201 }));
    expect(await turn()).toEqual({ status: 'unavailable', reached: true });
  });
});

describe('what she says', () => {
  it('only a lost connection is called one', () => {
    expect(FAULT_WORDS.unreachable).toMatch(/could not reach the server/);
    for (const f of ['no-ai', 'signed-out', 'busy'] as const) expect(FAULT_WORDS[f]).not.toMatch(/reach the server|not connected/i);
    expect(statusWords('unreachable')).toBe('Not connected');
    expect(statusWords('no-ai')).toMatch(/^Online/);
    expect(statusWords(undefined)).toBe('Online');
  });
});
