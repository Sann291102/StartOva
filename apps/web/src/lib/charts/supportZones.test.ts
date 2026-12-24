import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { candleTime } from './drawings';
import { highLowZones, zoneDrawings, zoneInWords } from './supportZones';
import { runStudy } from './studies/run';

const at = (i: number) => new Date(1_700_000_000_000 + i * 900_000);
const bar = (i: number, low: number, high: number): Candle => ({ timestamp: at(i), open: low + 1, close: high - 1, low, high, volume: 1 });
/** Down to 100 at bars 0 and 10, up to 200 at bar 20; every bar is 10 high. */
const lows = [100, 110, 120, 130, 140, 150, 140, 130, 120, 110, 101, 110, 120, 130, 140, 150, 160, 170, 180, 185, 190, 180, 170, 160, 150];
const bars = lows.map((l, i) => bar(i, l, l + 10));

describe('support at the lowest prices, resistance at the highest', () => {
  it('one zone each, at the very bottom and the very top, one usual bar high', () => {
    const z = highLowZones(bars)!;
    expect(z.support).toMatchObject({ bottom: 100, top: 110, from: 0 });
    expect(z.resistance).toMatchObject({ bottom: 190, top: 200 });
  });

  it('counts separate visits, each at its furthest bar', () => {
    const z = highLowZones(bars)!;
    expect(z.support.visits).toEqual([0, 10]);
    expect(z.resistance.visits).toEqual([20]);
    expect(zoneInWords(z.support)).toBe('Support is 100 to 110, the lowest prices on your screen. Price came there twice.');
    expect(zoneInWords(z.resistance)).toBe('Resistance is 190 to 200, the highest prices on your screen. Price came there once.');
  });

  it('only bars on screen count', () => {
    const view = { from: candleTime(bars[4]!), to: candleTime(bars[18]!) };
    const z = highLowZones(bars, view)!;
    expect(z.support.bottom).toBe(101);
    expect(z.resistance.top).toBe(190);
  });

  it('the zones never meet, also where single bars are very high', () => {
    const wild = Array.from({ length: 12 }, (_, i) => bar(i, 100 + (i % 2), 200 + (i % 2)));
    const z = highLowZones(wild)!;
    expect(z.support.top).toBeLessThan(z.resistance.bottom);
  });

  it('too few bars, or no movement: none', () => {
    expect(highLowZones(bars.slice(0, 9))).toBeNull();
    expect(highLowZones(Array.from({ length: 20 }, (_, i) => ({ ...bar(i, 100, 100), open: 100, close: 100 })))).toBeNull();
  });

  it('a question whether support still holds reads the zone that is drawn', () => {
    const drawings = zoneDrawings(highLowZones(bars)!.support, bars);
    const input = { candles: bars, lastPrice: 155, drawings, fresh: 'closed' as const, now: at(40) };
    expect(runStudy('support-check', input).say).toMatch(/^Yes, so far\. .*below 100\.$/);
    const fell = [...bars, bar(25, 80, 90)];
    expect(runStudy('support-check', { ...input, candles: fell }).say).toMatch(/^No\. A bar closed below 100/);
  });
});
