import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openNotificationStream } from './notificationStream';

/** The bell's stream has to outlive the 15-minute token it was opened with. */
let token = 'first';
const renew = vi.fn(async (): Promise<'renewed' | 'refused' | 'unavailable'> => {
  token = 'second';
  return 'renewed';
});
const used: string[] = [];
let replies: Array<() => Response> = [];

const stream = (...frames: string[]) => () =>
  new Response(new ReadableStream({ start(c) { frames.forEach((f) => c.enqueue(new TextEncoder().encode(f))); c.close(); } }), { status: 200 });
const refuse = (status: number) => () => new Response('{}', { status });

beforeEach(() => {
  vi.useFakeTimers();
  token = 'first';
  used.length = 0;
  replies = [];
  renew.mockClear();
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => {
    used.push(init.headers.Authorization);
    const next = replies.shift();
    if (next) return next();
    // Nothing scripted: a stream that stays open until it is closed.
    return new Response(new ReadableStream({ start(c) { init.signal.addEventListener('abort', () => c.error(new Error('aborted'))); } }), { status: 200 });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const open = (onChange = vi.fn()) => ({
  onChange,
  close: openNotificationStream({ url: '/notifications/stream', getToken: () => token, renewSession: renew, onChange }),
});

describe('openNotificationStream', () => {
  it('tells about a message, also when it arrives in two pieces', async () => {
    replies = [stream('event: noti', 'fication\ndata: {}\n\n: ping\n\n')];
    const s = open();
    await vi.advanceTimersByTimeAsync(10);
    expect(s.onChange).toHaveBeenCalledTimes(1);
    s.close();
  });

  it('renews an old token and goes on with the new one', async () => {
    replies = [refuse(401)];
    const s = open();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(used).toEqual(['Bearer first', 'Bearer second']);
    s.close();
  });

  it('looks for missed messages after a break', async () => {
    replies = [stream()];
    const s = open();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(used).toHaveLength(2);
    expect(s.onChange).toHaveBeenCalledTimes(1);
    s.close();
  });

  it('asks less and less often while the server is away', async () => {
    replies = Array.from({ length: 50 }, () => refuse(503));
    const s = open();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(used.length).toBeGreaterThan(5);
    expect(used.length).toBeLessThan(50);
    s.close();
  });

  it('stops when the session is refused, and when it is closed', async () => {
    renew.mockResolvedValueOnce('refused');
    replies = [refuse(401)];
    open();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(used).toHaveLength(1);

    replies = [refuse(503)];
    const s = open();
    await vi.advanceTimersByTimeAsync(1);
    s.close();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(used).toHaveLength(2);
  });
});
