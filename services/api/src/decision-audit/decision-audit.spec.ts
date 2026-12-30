import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { classify, marketAt, summarise, weigh, type DecisionCase } from './decision-audit';

/** TEST DATA: made-up decisions. */
const check = (key: string, result: 'pass' | 'fail' | 'not_assessed', gating = false) => ({ key, label: key, result, detail: `${key} ${result}`, gating });
const base: DecisionCase = {
  id: '1', path: 'zone', at: '2026-12-24T04:01:00.000Z', symbol: 'ABC', direction: 'long', contract: null, strategy: 'First retest', ruleVersion: '1', executed: true, refusedBy: null, candleAt: '2026-12-24T03:55:00.000Z', candleAgeMinutes: 6, regime: null,
  rules: [check('latest_bos', 'pass', true), check('vwap_side', 'pass'), check('sector_agrees', 'pass')], risk: [{ id: 'cap', label: 'Cap', passed: true, detail: '' }], committee: null, confidence: null, market: null,
  result: { plannedEntry: 100, fill: 100, exit: 98, exitReason: 'STOP', pnl: -200, r: -1, minutes: 12 },
};
const on = (over: Partial<DecisionCase>) => classify({ ...base, ...over }).class;

describe('a losing trade is not a wrong decision by itself', () => {
  it('rules kept, data current, evidence agreed: sound, whatever it earned', () => {
    expect(on({})).toBe('sound-unfavourable');
    expect(on({ result: { ...base.result!, pnl: 300, r: 1.5, exitReason: 'TARGET' } })).toBe('sound-favourable');
  });
  it('a winning trade can be a wrong decision', () => {
    const won = { ...base.result!, pnl: 900, r: 3, exitReason: 'TARGET' };
    expect(on({ rules: [check('latest_bos', 'fail', true)], result: won })).toBe('rule-violation');
    expect(on({ candleAgeMinutes: 40, result: won })).toBe('bad-input');
    expect(on({ rules: [check('latest_bos', 'pass', true), check('vwap_side', 'fail'), check('sector_agrees', 'fail')], result: won })).toBe('evidence-ignored');
  });
});

describe('what was wrong, in order', () => {
  it('a rule that was not assessed is not a rule that passed', () => expect(on({ rules: [check('latest_bos', 'not_assessed', true)] })).toBe('rule-violation'));
  it('a risk check that failed on a trade that was placed', () => expect(on({ risk: [{ id: 'cap', label: 'Cap', passed: false, detail: '21 of 20' }] })).toBe('rule-violation'));
  it('no candle recorded, or one from the future', () => { expect(on({ candleAt: null, candleAgeMinutes: null })).toBe('bad-input'); expect(on({ candleAgeMinutes: -3 })).toBe('bad-input'); });
  it('an emergency exit and a stop that did not hold are the execution', () => {
    expect(on({ result: { ...base.result!, exitReason: 'EMERGENCY' } })).toBe('execution-fault');
    expect(on({ result: { ...base.result!, r: -2.3 } })).toBe('execution-fault');
  });
  it('one check against it is not most of the evidence', () => expect(on({ rules: [check('latest_bos', 'pass', true), check('vwap_side', 'fail'), check('sector_agrees', 'pass')] })).toBe('sound-unfavourable'));
  it('the index counts as one of them, and only when it is clear', () => {
    const market = { symbol: 'NIFTY', barAt: '', close: 1, fromOpenPct: -0.4, openingRange: 'below', structure: 'downtrend', event: 'bearish', side: 'bearish' } as const, rules = [check('latest_bos', 'pass', true), check('vwap_side', 'fail')];
    expect(on({ rules, market })).toBe('evidence-ignored');
    expect(on({ rules, market: { ...market, side: 'unclear' } })).toBe('sound-unfavourable');
    expect(on({ rules, market, direction: 'short' })).toBe('sound-unfavourable');
  });
  it('refused, and no outcome', () => {
    expect(classify({ ...base, executed: false, refusedBy: { id: 'max-orders-per-day', detail: null } })).toEqual({ class: 'refused', because: ['max-orders-per-day'] });
    expect(on({ result: { ...base.result!, pnl: null } })).toBe('open');
  });
});

describe('the evidence of a decision', () => {
  it('keeps both sides, and who said nothing', () => {
    const w = weigh({ ...base, rules: [check('a', 'pass'), check('b', 'fail'), check('c', 'not_assessed')], committee: { verdict: 'TRADE', supporting: 1, opposing: 1, contributors: [{ id: 'desk', stance: 'opposes', detail: 'x' }, { id: 'memory', stance: 'absent', detail: 'y' }] } });
    expect(w).toEqual({ supports: ['a: a pass'], opposes: ['b: b fail', 'desk: x'], silent: ['c: c not_assessed'] });
  });
});

/** 15-minute bars from 9:15 on two Indian days; the second falls by `step` a bar. */
function days(step: number): Candle[] {
  return [0, 1].flatMap((d) => Array.from({ length: 25 }, (_, i) => {
    const wave = Math.sin(i / 2) * 6, close = 25_000 + wave + (d ? step * (i + 1) : 0), open = 25_000 + Math.sin((i - 1) / 2) * 6 + (d ? step * i : 0);
    return { timestamp: new Date(Date.UTC(2026, 11, 23 + d, 3, 45 + 15 * i)), open, close, high: Math.max(open, close) + 2, low: Math.min(open, close) - 2, volume: 100 };
  }));
}

describe('the index at the moment of a decision', () => {
  const at = (h: number, m: number) => new Date(Date.UTC(2026, 11, 24, h, m));
  it('is read from the bars that were finished then', () => {
    const bars = days(-12), noon = marketAt('NIFTY', bars, at(6, 31))!;
    expect(noon).toMatchObject({ side: 'bearish', openingRange: 'below', barAt: '2026-12-24T06:15:00.000Z' });
    // Later bars change nothing about what was known.
    expect(marketAt('NIFTY', bars.filter((b) => b.timestamp < at(6, 30)), at(6, 31))).toEqual(noon);
  });
  it('has no opening range in the first half hour, and nothing before a bar is finished', () => {
    expect(marketAt('NIFTY', days(-12), at(4, 1))?.openingRange).toBeNull();
    expect(marketAt('NIFTY', days(-12), at(3, 50))).toBeNull();
  });
  it('rises the same way', () => expect(marketAt('NIFTY', days(12), at(6, 31))?.side).toBe('bullish'));
});

describe('a day', () => {
  it('counts both sides, the refusals and when a limit began', () => {
    const cap = { executed: false, refusedBy: { id: 'max-orders-per-day', detail: null }, result: null };
    const s = summarise([base, { ...base, id: '2', at: '2026-12-24T04:31:00.000Z', ...cap }, { ...base, id: '3', at: '2026-12-24T04:20:00.000Z', direction: 'short', ...cap }]);
    expect(s).toMatchObject({ decisions: 3, executed: { long: 1, short: 0 }, refused: { long: 1, short: 1 }, lastEntry: base.at, refusals: [{ id: 'max-orders-per-day', count: 2, first: '2026-12-24T04:20:00.000Z' }] });
    expect(s.buckets.map((b) => b.from)).toEqual(['09:30', '09:45', '10:00']);
  });
});
