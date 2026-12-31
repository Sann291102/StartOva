import { describe, expect, it } from 'vitest';
import { footprintEvidence } from './evidence';
import type { FootprintBar } from './footprint';

const at = (day: string, hm: string) => Date.parse(`${day}T${hm}:00+05:30`);
type Row = [price: number, sold: number, bought: number];
const bar = (day: string, hm: string, open: number, close: number, rows: Row[], more: Partial<FootprintBar> = {}): FootprintBar => {
  const prices = [open, close, ...rows.map((r) => r[0])];
  return { time: at(day, hm), open, close, high: Math.max(...prices), low: Math.min(...prices), levels: rows.map(([price, sellVolume, buyVolume]) => ({ price, sellVolume, buyVolume })), ...more };
};
const D1 = '2026-12-30', D2 = '2026-12-31';

describe('evidence from the saved minutes', () => {
  it('has nothing to say about nothing', () => {
    expect(footprintEvidence([], 0.05)).toBeNull();
    expect(footprintEvidence([bar(D2, '10:00', 100, 100, [])], 0.05)).toBeNull();
    // Before the open there is no footprint.
    expect(footprintEvidence([bar(D2, '09:05', 100, 100, [[100, 5, 5]])], 0.05)).toBeNull();
  });

  it('counts each session on its own, and what changed between them', () => {
    const e = footprintEvidence([
      bar(D1, '10:00', 100, 101, [[100, 10, 30], [101, 5, 5]], { openInterest: 1000, oiDelta: 10, missedVolume: 7 }),
      bar(D2, '10:00', 102, 101, [[102, 60, 10], [101, 20, 10]], { openInterest: 1300, oiDelta: 40, missedVolume: 0 }),
      bar(D2, '10:01', 101, 103, [[101, 0, 40], [103, 0, 10]], { openInterest: 1350, oiDelta: 50, missedVolume: 0 }),
    ], 1)!;
    expect(e.sessions.map((s) => s.day)).toEqual([D1, D2]);
    expect(e.sessions[0]).toMatchObject({ volume: 50, bought: 35, sold: 15, delta: 20, busiestPrice: 100, openInterest: 1000, openInterestChange: 10, missed: 7, minutes: 1 });
    expect(e.sessions[1]).toMatchObject({ open: 102, high: 103, low: 101, close: 103, volume: 150, delta: -10, openInterest: 1350, openInterestChange: 90, missed: 0, minutes: 2 });
    expect(e.cumulative).toEqual({ now: -10, highest: 0, lowest: -60 });
    expect(e.change).toEqual({ volume: 100, delta: -30, openInterest: 350 });
  });

  it('does not make up what the rows do not have', () => {
    const e = footprintEvidence([bar(D2, '10:00', 100, 100, [[100, 5, 5]])], 0.05)!;
    expect(e.sessions[0]).toMatchObject({ openInterest: null, openInterestChange: null, missed: null });
    expect(e.change).toBeNull();
  });

  it('names the prices where one side was the most ahead', () => {
    const e = footprintEvidence([bar(D2, '10:00', 100, 104, [[100, 90, 10], [102, 10, 20], [104, 5, 200]])], 1)!;
    expect(e.zones.sold[0]).toEqual({ from: 100, to: 100, bought: 10, sold: 90, delta: -80 });
    expect(e.zones.bought[0]).toEqual({ from: 104, to: 104, bought: 200, sold: 5, delta: 195 });
  });

  it('finds three rows in a row where buyers were three times ahead, and not two', () => {
    const three: Row[] = [[100, 10, 0], [101, 10, 40], [102, 10, 40], [103, 10, 40]];
    expect(footprintEvidence([bar(D2, '10:00', 100, 103, three)], 1)!.imbalances).toEqual([{ time: at(D2, '10:00'), side: 'bought', from: 101, to: 103, rows: 3 }]);
    expect(footprintEvidence([bar(D2, '10:00', 100, 102, three.slice(0, 3))], 1)!.imbalances).toEqual([]);
  });

  it('calls it absorption only when much was sold and the price did not fall', () => {
    const quiet = ['10:00', '10:01', '10:02', '10:03'].map((hm) => bar(D2, hm, 100, 100, [[100, 10, 10]]));
    const sold = (close: number) => footprintEvidence([...quiet, bar(D2, '10:04', 100, close, [[100, 90, 10]])], 1)!.absorption;
    expect(sold(100)).toEqual([{ time: at(D2, '10:04'), side: 'sold', volume: 100, delta: -80, open: 100, close: 100 }]);
    // The price went the way of the volume: nothing was absorbed.
    expect(sold(99)).toEqual([]);
  });

  it('gives five sessions at most, also of a long record', () => {
    const days = ['21', '22', '23', '24', '28', '29', '30'].map((d) => bar(`2026-12-${d}`, '10:00', 100, 100, [[100, 1, 2]]));
    expect(footprintEvidence(days, 1)!.sessions.map((s) => s.day.slice(8))).toEqual(['23', '24', '28', '29', '30']);
  });
});
