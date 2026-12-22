import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { applyNotice, backoffMs, liveInterval, liveState, parseSse } from './live';

describe('parseSse', () => {
  it('reads complete frames and keeps the incomplete rest for the next chunk', () => {
    const { frames, rest } = parseSse('retry: 3000\n: connected\n\nid: 1\nevent: hello\ndata: {"at":"x"}\n\nid: 2\nevent: pa');
    expect(frames).toEqual([{ event: 'hello', id: '1', data: { at: 'x' } }]);
    expect(rest).toBe('id: 2\nevent: pa');
    const next = parseSse(rest + 'ss\ndata: {"runId":"r"}\n\n');
    expect(next.frames).toEqual([{ event: 'pass', id: '2', data: { runId: 'r' } }]);
    expect(next.rest).toBe('');
  });

  it('drops comments, heartbeats and frames that are not JSON', () => {
    expect(parseSse(': ping\n\nevent: pass\ndata: not json\n\n').frames).toEqual([]);
  });

  it('accepts CRLF line endings', () => {
    expect(parseSse('event: agents\r\ndata: {"at":"t"}\r\n\r\n').frames).toEqual([{ event: 'agents', id: null, data: { at: 't' } }]);
  });
});

describe('backoffMs', () => {
  it('doubles from about a second to at most thirty, with jitter', () => {
    expect(backoffMs(0, () => 1)).toBe(1_000);
    expect(backoffMs(0, () => 0)).toBe(500);
    expect(backoffMs(3, () => 1)).toBe(8_000);
    expect(backoffMs(12, () => 1)).toBe(30_000);
  });
});

describe('liveInterval', () => {
  it('polls at the normal pace while the stream is not live', () => {
    expect(liveState().status).not.toBe('live');
    expect(liveInterval(10_000)()).toBe(10_000);
  });
});

describe('applyNotice', () => {
  function client() {
    const c = new QueryClient();
    const spy = vi.spyOn(c, 'invalidateQueries').mockResolvedValue();
    return { c, spy };
  }
  const groups = (spy: ReturnType<typeof client>['spy']) => {
    const keys = [
      ['intelligence', 'pipeline'],
      ['intelligence', 'decisions'],
      ['intelligence', 'agents'],
      ['intelligence', 'activity', 'all'],
      ['intelligence', 'market', 'top'],
      ['intelligence', 'quotes', 'NIFTY'],
      ['intelligence', 'access'],
      ['notifications'],
    ];
    const hit = new Set<string>();
    for (const [arg] of spy.mock.calls) {
      const f = arg as { predicate?: (q: { queryKey: readonly unknown[] }) => boolean; queryKey?: readonly unknown[] };
      for (const k of keys) {
        const match = f.predicate ? f.predicate({ queryKey: k }) : f.queryKey && f.queryKey.every((p, i) => k[i] === p);
        if (match) hit.add(k.slice(0, 2).join('/'));
      }
    }
    return Array.from(hit).sort();
  };

  it('re-reads the pass-derived panels on a pass notice, never the quote rail or other features', () => {
    const { c, spy } = client();
    applyNotice(c, { event: 'pass', id: '2', data: {} }, false);
    expect(groups(spy)).toEqual(['intelligence/agents', 'intelligence/decisions', 'intelligence/market', 'intelligence/pipeline']);
  });

  it('re-reads the stage only when a pass has finished', () => {
    const read = (status: string) => {
      const calls: { predicate?: (q: unknown) => boolean }[] = [];
      applyNotice({ invalidateQueries: (f: never) => (calls.push(f), Promise.resolve()) } as never, { event: 'pass', id: '2', data: { status } }, false);
      return calls.some((f) => f.predicate?.({ queryKey: ['intelligence', 'stage'] }));
    };
    expect([read('running'), read('ok')]).toEqual([false, true]);
  });

  it('re-reads agents and activity on an agents notice', () => {
    const { c, spy } = client();
    applyNotice(c, { event: 'agents', id: '3', data: { at: 't' } }, false);
    expect(groups(spy)).toEqual(['intelligence/activity', 'intelligence/agents']);
  });

  it('re-reads everything on a reconnect, nothing on the first hello', () => {
    const first = client();
    applyNotice(first.c, { event: 'hello', id: '1', data: {} }, true);
    expect(first.spy).not.toHaveBeenCalled();
    const again = client();
    applyNotice(again.c, { event: 'hello', id: '1', data: {} }, false);
    expect(groups(again.spy)).toContain('intelligence/market');
    expect(groups(again.spy)).not.toContain('notifications/');
  });

  it('records the feed state from a market notice and ignores an unknown one', () => {
    const { c } = client();
    applyNotice(c, { event: 'market', id: '4', data: { state: 'stale', asOf: '2026-12-21T09:00:00.000Z' } }, false);
    expect(liveState()).toMatchObject({ feed: 'stale', feedAsOf: '2026-12-21T09:00:00.000Z' });
    applyNotice(c, { event: 'market', id: '5', data: { state: 'great' } }, false);
    expect(liveState().feed).toBeNull();
  });

  it('re-checks access when the server says access ended', () => {
    const { c, spy } = client();
    applyNotice(c, { event: 'access', id: '6', data: { allowed: false } }, false);
    expect(groups(spy)).toEqual(['intelligence/access']);
  });
});
