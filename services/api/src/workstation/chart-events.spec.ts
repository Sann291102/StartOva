import { describe, expect, it } from 'vitest';
import { EVENT_LABEL, chartEvents, readEvents } from './chart-events';
import { bannedWording } from './evidence-record';
import { CANDLE_MS, STRUCTURE_RULES_VERSION } from './structure-engine';
import { rowStructure } from './structure-view';

// Unit fixtures, not market data.
const LAST = Date.parse('2026-12-18T05:00:00Z'); // 10:30 IST candle open
const NOW = LAST + CANDLE_MS + 30_000;
const opts = { enabled: true, marketOpen: true, now: NOW };

const snap = (evidence: unknown, over: Partial<{ ruleVersion: string; lastClosedAt: Date | null }> = {}) => ({
  ruleVersion: STRUCTURE_RULES_VERSION,
  lastClosedAt: new Date(LAST),
  scannedAt: new Date(NOW),
  evidence,
  ...over,
});

describe('chart events (milestone 5)', () => {
  it('returns times, kinds, sides and fixed words, never a price', () => {
    const stored = {
      vwap: 2345.67,
      bull: { top: 2350.5 },
      events: [
        { at: LAST - 3 * CANDLE_MS, kind: 'zone_formed', side: 'bull', top: 2350.5, bottom: 2340.25 },
        { at: LAST, kind: 'zone_retest', side: 'bull' },
      ],
    };
    const r = chartEvents('RELIANCE', snap(stored), opts);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.events).toEqual([
      { at: new Date(LAST - 3 * CANDLE_MS).toISOString(), kind: 'zone_formed', side: 'bull', label: 'Demand zone formed' },
      { at: new Date(LAST).toISOString(), kind: 'zone_retest', side: 'bull', label: 'Price returned to a demand zone' },
    ]);
    const json = JSON.stringify(r);
    expect(json).not.toMatch(/2350|2340|2345/);
    expect(bannedWording(json.replace(/"(at|lastClosedAt|scannedAt)":"[^"]+"/g, ''))).toEqual([]);
    expect(r.stale).toBe(false);
  });

  it('every label passes the customer wording rules', () => {
    for (const byKind of Object.values(EVENT_LABEL)) for (const label of Object.values(byKind)) expect(bannedWording(label), label).toEqual([]);
  });

  it('drops malformed stored events instead of repairing them', () => {
    expect(readEvents('x')).toBeNull();
    expect(readEvents([{ at: 'x', kind: 'bos', side: 'bull' }, { at: 1, kind: 'entry', side: 'bull' }, { at: 1, kind: 'bos', side: 'long' }, null])).toEqual([]);
  });

  it('names why nothing can be drawn', () => {
    expect(chartEvents('A', null, opts)).toEqual({ status: 'unavailable', symbol: 'A', reason: 'not_scanned' });
    expect(chartEvents('A', null, { ...opts, enabled: false })).toMatchObject({ reason: 'scan_off' });
    expect(chartEvents('A', snap({ events: [] }, { ruleVersion: 'structure-v0' }), opts)).toMatchObject({ reason: 'old_rules' });
    expect(chartEvents('A', snap({ unavailable: 'too_few_candles' }), opts)).toMatchObject({ reason: 'too_few_candles' });
    expect(chartEvents('A', snap({ unavailable: 'candles_unreachable' }), opts)).toMatchObject({ reason: 'candles_unreachable' });
    // Written before milestone 5: no events yet.
    expect(chartEvents('A', snap({ bull: {} }), opts)).toMatchObject({ reason: 'not_scanned' });
  });

  it('is stale when the market is open and the scan is behind', () => {
    const r = chartEvents('A', snap({ events: [] }), { ...opts, now: LAST + 10 * CANDLE_MS });
    expect(r).toMatchObject({ status: 'ok', stale: true });
    expect(chartEvents('A', snap({ events: [] }), { ...opts, marketOpen: false, now: LAST + 10 * CANDLE_MS })).toMatchObject({ stale: false });
  });
});

describe('board rows never carry a price in their working (milestone 5 leak fix)', () => {
  it('drops price-shaped lines from snapshots written before the fix', () => {
    const side = {
      vwap: true,
      ob: 'fresh',
      bos: true,
      fvg: 'open',
      sweep: false,
      retest: 0,
      state: { key: 'fresh-untested', label: 'Fresh zone, untested' },
      working: ['VWAP 2345.67: last close 2350.10 is above it', 'Bullish gap 2340.25–2344.00 left in the last hour, still open', 'No sweep in the last hour'],
    };
    const r = rowStructure('bull', { symbol: 'A', ruleVersion: STRUCTURE_RULES_VERSION, lastClosedAt: new Date(LAST), scannedAt: new Date(NOW), evidence: { bull: side, bear: side } }, opts);
    expect(r.status).toBe('ok');
    if (r.status === 'ok') expect(r.working).toEqual(['No sweep in the last hour']);
  });
});
