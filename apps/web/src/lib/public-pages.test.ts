import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FALLERS, RISERS, SAMPLE_STOCKS, drawFan } from '@/components/public/sample-market';
import { nextPath } from './next-path';
import { clearSession, newestRefreshToken, writeSession } from './session-storage';

describe('the page a person was on their way to', () => {
  it.each([['/trade?symbol=A#x', '/trade?symbol=A#x'], ['/portfolio', '/portfolio']])('%s is followed', (next, want) => {
    expect(nextPath(`?next=${encodeURIComponent(next)}`)).toBe(want);
  });
  it.each(['//evil.example', '/\\evil.example', '/\t/evil.example', '/.//evil.example', '/a/..//evil.example', '/%2e//evil.example', 'https://evil.example', 'javascript:alert(1)', 'trade', ''])('%j is not', (next) => {
    expect(nextPath(`?next=${encodeURIComponent(next)}`)).toBeNull();
  });
});

describe('the newest refresh token', () => {
  const box = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  const access = (sub: string, n = 0) => `h.${btoa(JSON.stringify({ sub, n }))}.s`;
  const device = box();
  const tab = () => { const own = box(); return <T,>(act: () => T): T => { vi.stubGlobal('window', { localStorage: device, sessionStorage: own }); return act(); }; };
  beforeEach(() => ['a', 'b'].forEach((s) => device.removeItem(`startova_refresh:${s}`)));
  afterEach(() => vi.unstubAllGlobals());

  it('is shared by two tabs of one person and never by two people', () => {
    const [one, two, other] = [tab(), tab(), tab()];
    one(() => writeSession(access('a'), 'a1'));
    two(() => writeSession(access('a'), 'a1'));
    other(() => writeSession(access('b'), 'b1'));
    one(() => writeSession(access('a', 1), 'a2'));
    expect(two(newestRefreshToken)).toBe('a2');
    expect(other(newestRefreshToken)).toBe('b1');
  });

  it('is gone in the second tab after the person logged out in the first', () => {
    const [one, two] = [tab(), tab()];
    one(() => writeSession(access('a'), 'a1'));
    two(() => writeSession(access('a'), 'a1'));
    one(clearSession);
    expect(two(newestRefreshToken)).toBeNull();
  });
});

describe('the sample market', () => {
  it('is the one of the design: 116 up, 90 down, and the same every time', () => {
    expect([SAMPLE_STOCKS.length, RISERS.length, FALLERS.length]).toEqual([208, 116, 90]);
    expect(RISERS.slice(0, 2).map((s) => [s.symbol, s.change, +s.price.toFixed(2)])).toEqual([['METAL01', 3.18, expect.any(Number)], ['METAL14', 3.16, 1809.31]]);
    const shape = { width: 390, height: 290, from: 14, to: 262, bar: 300, top: 16, bottom: 274, steps: 18, power: 1.8, amp: 1.5 };
    expect(drawFan(shape).up.slice(0, 40)).toBe('M14 161l14 -1l14 -3l13 -5l14 -5l14 -4l14');
  });
});
