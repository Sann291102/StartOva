import { describe, expect, it } from 'vitest';
import { blocksOf, stageBlocks } from './stage-blocks';
import { STRUCTURE_RULES_VERSION, analyseStructure, type Candle, type SideEvidence, type Zone } from './structure-engine';
import type { SnapshotRow } from './structure-view';

const at = (time: string) => Date.parse(`2026-12-24T${time}:00+05:30`);
const side = (zoneFormedAt: number | null) => ({
  vwap: null, ob: zoneFormedAt === null ? 'none' : 'fresh', bos: false, fvg: 'none', sweep: false, retest: 0, state: { key: 'no-zone', label: 'x' }, working: [], zoneFormedAt,
}) as SideEvidence;
const zone = (kind: Zone['kind'], formedAt: number, over: Partial<Zone> = {}): Zone => ({ kind, top: 101, bottom: 100, formedAt, departureEnd: 0, departureAtr: 2, touches: 0, status: 'fresh', brokenAt: null, touchedAt: [], ...over });
const snap = (symbol: string, blocks: unknown, over: Partial<SnapshotRow> = {}): SnapshotRow => ({
  symbol, ruleVersion: STRUCTURE_RULES_VERSION, lastClosedAt: new Date(at('15:25')), scannedAt: new Date(at('15:31')), evidence: { bull: side(null), bear: side(null), blocks }, ...over,
});
const block = { top: 101, bottom: 100, formedAt: '2026-12-24T06:00:00.000Z', status: 'fresh', touches: 0, brokenAt: null };

describe('the order block a scan keeps', () => {
  it('is the zone the evidence names, on its own side, however many are newer', () => {
    const newer = Array.from({ length: 12 }, (_, n) => zone('demand', at('14:00') - n * 300_000, { status: 'broken', brokenAt: at('14:30') }));
    const zones = [...newer, zone('supply', at('11:30'), { top: 111, bottom: 110 }), zone('demand', at('11:30'), { status: 'touched', touches: 2 })];
    expect(blocksOf({ zones, bull: side(at('11:30')), bear: side(at('11:30')) })).toEqual({
      bull: { ...block, status: 'touched', touches: 2 },
      bear: { ...block, top: 111, bottom: 110 },
    });
    expect(blocksOf({ zones, bull: side(null), bear: side(null) })).toEqual({ bull: null, bear: null });
  });

  it('agrees with the engine on real candles of a base and a move away', () => {
    const start = at('09:15');
    const closes = [...Array.from({ length: 20 }, (_, i) => 100 + (i % 2) * 0.1), 101, 102, 103, 104, 104.2, 104.1];
    const candles: Candle[] = closes.map((c, i) => { const o = closes[i - 1] ?? 100; return { t: start + i * 300_000, o, c, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, v: 100 }; });
    const out = analyseStructure(candles, start + 26 * 300_000 + 1);
    if (!out.ok) throw new Error(out.reason);
    const { bull } = blocksOf(out.result);
    expect(out.result.bull.ob).not.toBe('none');
    expect(bull).toMatchObject({ formedAt: new Date(out.result.bull.zoneFormedAt!).toISOString(), status: 'fresh' });
    expect(bull!.top).toBeGreaterThan(bull!.bottom);
    expect(bull!.top).toBeLessThan(101);
  });
});

describe('the order blocks of the stage', () => {
  it('come back as they were kept', () =>
    expect(stageBlocks([snap('AAA', { bull: block, bear: { ...block, status: 'broken', brokenAt: '2026-12-24T08:40:00.000Z' } })])).toEqual([
      { symbol: 'AAA', lastClosedAt: '2026-12-24T09:55:00.000Z', bull: block, bear: { ...block, status: 'broken', brokenAt: '2026-12-24T08:40:00.000Z' } },
    ]));

  it('say none only where the scan looked and saw none', () => {
    expect(stageBlocks([snap('AAA', { bull: null, bear: null })])).toEqual([{ symbol: 'AAA', lastClosedAt: '2026-12-24T09:55:00.000Z', bull: null, bear: null }]);
    expect(stageBlocks([
      snap('BEFORE', undefined),
      snap('OLD', { bull: block, bear: null }, { ruleVersion: 'structure-v0' }),
      snap('BLIND', null, { evidence: { unavailable: 'candles_unreachable' }, lastClosedAt: null }),
      snap('EMPTY', null, { evidence: null }),
    ])).toEqual([]);
  });

  it.each([
    ['no height', { top: 100 }], ['upside down', { top: 99 }], ['a price of nothing', { bottom: 0 }], ['words for a price', { top: '101' }],
    ['no time', { formedAt: 'soon' }], ['another state', { status: 'strange' }], ['half a return', { touches: 0.5 }], ['a broken time', { brokenAt: 'x' }],
  ])('leave a stock out whose block has %s', (_why, over) => expect(stageBlocks([snap('AAA', { bull: { ...block, ...over }, bear: null })])).toEqual([]));
});
