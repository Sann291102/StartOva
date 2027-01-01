import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeDhanFeed } from './useDhanLiveFeed';

/**
 * A browser tries a LOST event stream again by itself. One that is ANSWERED with an error, as the
 * website does while the price service starts, it closes for good: every page that was open then
 * said "No price" until somebody loaded it again.
 */
class Source {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static all: Source[] = [];
  readyState = Source.CONNECTING;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) { Source.all.push(this); }
  close() { this.readyState = Source.CLOSED; }
  fail(state: number) { this.readyState = state; this.onerror?.(); }
  send(ltp: number) { this.readyState = Source.OPEN; this.onmessage?.({ data: JSON.stringify({ marketOpen: true, indices: [{ symbol: 'NIFTY', ltp }], stocks: [], etfs: [], commodities: [] }) }); }
}

let seen: string[] = [];
let stop: () => void = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', Source);
  Source.all = [];
  seen = [];
  stop = subscribeDhanFeed((s) => seen.push(`${s.status} ${s.snapshot?.indices[0]?.ltp ?? '-'}`));
});
afterEach(() => { stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const last = () => seen[seen.length - 1];

describe('the live price stream', () => {
  it('is opened again after the service answered with an error, and the prices come back', () => {
    Source.all[0]!.send(100);
    Source.all[0]!.fail(Source.CLOSED);
    for (let i = 1; i <= 5; i += 1) { vi.advanceTimersByTime(40_000); Source.all[i]!.fail(Source.CLOSED); }
    expect(last()).toBe('unreachable 100');
    vi.advanceTimersByTime(40_000);
    Source.all[6]!.send(101);
    expect(last()).toBe('live 101');
  });
  it('leaves a lost connection to the browser, which is trying already', () => {
    Source.all[0]!.fail(Source.CONNECTING);
    vi.advanceTimersByTime(120_000);
    expect(Source.all).toHaveLength(1);
  });
  it('asks no more once no page is listening', () => {
    Source.all[0]!.fail(Source.CLOSED);
    stop();
    vi.advanceTimersByTime(120_000);
    expect(Source.all).toHaveLength(1);
  });
});
