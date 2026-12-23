import { describe, expect, it } from 'vitest';
import { FALLERS, RISERS, SAMPLE_STOCKS, drawFan } from '@/components/public/sample-market';
import { nextPath } from './next-path';

describe('the page a person was on their way to', () => {
  it.each([['/trade?symbol=A#x', '/trade?symbol=A#x'], ['/portfolio', '/portfolio']])('%s is followed', (next, want) => {
    expect(nextPath(`?next=${encodeURIComponent(next)}`)).toBe(want);
  });
  it.each(['//evil.example', '/\\evil.example', '/\t/evil.example', '/.//evil.example', '/a/..//evil.example', '/%2e//evil.example', 'https://evil.example', 'javascript:alert(1)', 'trade', ''])('%j is not', (next) => {
    expect(nextPath(`?next=${encodeURIComponent(next)}`)).toBeNull();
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
