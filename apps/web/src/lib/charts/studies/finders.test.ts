import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { candleTime } from '../drawings';
import { swings, turns } from './bars';
import { STUDY_IDS, type StudyId } from './catalogue';
import { isOnChart } from './facts';
import { runStudy, type StudyInput } from './run';
import { cornersOf, TEST_MARKETS, testMarket, type TestMarket } from './testMarkets';

const NOW = new Date('2026-12-24T10:30:00Z');

describe('asked for a fall, she takes a fall', () => {
  it('profiles the newest fall, or the newest rise, and not the bigger of the two', () => {
    expect(runStudy('profile-fall', { candles: testMarket('doubleTop'), lastPrice: null, drawings: [], fresh: 'closed', now: NOW }).say).toMatch(/^In this fall alone/);
    expect(runStudy('profile-rise', { candles: testMarket('doubleTop'), lastPrice: null, drawings: [], fresh: 'closed', now: NOW }).say).toMatch(/^In this rise alone/);
  });
  it('one line when calls and puts have the same strike', () => {
    const strikes = [{ strike: 24_800, calls: 9, puts: 9 }, { strike: 24_900, calls: 5, puts: 4 }];
    expect(runStudy('open-interest', { candles: testMarket('range'), lastPrice: null, drawings: [], fresh: 'closed', now: NOW, facts: { strikes } }).drawings.map((d) => d.label)).toEqual(['Most call and put OI 24,800']);
  });
});
const ask = (id: StudyId, candles: Candle[], more: Partial<StudyInput> = {}) => runStudy(id, { candles, lastPrice: candles.at(-1)!.close, drawings: [], fresh: 'closed', now: NOW, venue: 'NSE', ...more });
const on = (id: StudyId, market: TestMarket, options?: Parameters<typeof testMarket>[1], more?: Partial<StudyInput>) => ask(id, testMarket(market, options), more);

describe('the turns of a market', () => {
  it.each(TEST_MARKETS.filter((m) => !/Flag|pennant|sharp|cup|impulse/.test(m)))('%s: every turn is a real corner', (m) => {
    const corners = cornersOf(m);
    for (const t of turns(testMarket(m)).slice(1)) expect(corners.some(([b, p]) => b === t.index && Math.abs(p - t.price) < 1), `${t.kind} at ${t.index}`).toBe(true);
  });
  it('the newest bars are no swing before others confirm them', () => expect(swings(testMarket('up'), 5).every((s) => s.index <= 94)).toBe(true));
});

/** Every pattern on the chart that has it, and which other test markets really hold the same shape. */
const PATTERNS: Array<[StudyId, TestMarket[]]> = [
  ['double-top', ['doubleTop']],
  ['double-bottom', ['doubleBottom']],
  ['triple-top', ['tripleTop']],
  ['triple-bottom', ['tripleBottom']],
  ['head-shoulders', ['headShoulders']],
  ['inverse-head-shoulders', ['inverseHeadShoulders']],
  // The lows of the sweep are level and its highs fall: until the sweep that is a triangle.
  ['triangle', ['ascending', 'descending', 'symmetrical', 'sweep']],
  ['wedge', ['risingWedge', 'fallingWedge']],
  // The two trends step evenly, and the turn fell evenly before it.
  ['channel', ['risingChannel', 'fallingChannel', 'up', 'down', 'turn']],
  // Until price leaves them, three equal highs and the time before a breakout are boxes too.
  ['rectangle', ['range', 'tripleTop', 'tripleBottom', 'breakout']],
  ['flag', ['bullFlag', 'bearFlag']],
  ['pennant', ['pennant']],
  ['cup', ['cup']],
  ['trading-range', ['range']],
];

describe('chart patterns', () => {
  it.each(PATTERNS)('%s is found where it is', (id, markets) => {
    for (const m of markets) {
      const r = on(id, m);
      expect(r.drawings.length, `${m}: ${r.say}`).toBeGreaterThan(1 - Number(id === 'trading-range'));
    }
  });
  it.each(PATTERNS)('%s is refused on every chart that does not have it', (id, markets) => {
    const wrong = TEST_MARKETS.filter((m) => !markets.includes(m)).flatMap((m) => { const r = on(id, m); return r.drawings.length ? [`${m}: ${r.say}`] : []; });
    expect(wrong).toEqual([]);
  });
});

describe('chart patterns in words', () => {
  it('says the numbers of the bars, and what would end the reading', () => {
    expect(on('double-top', 'doubleTop').say).toBe('Yes, by its definition. Two highs at 25,000 and 24,998, and price then closed below 24,800. A close above 25,000 would end this reading.');
    expect(on('head-shoulders', 'headShoulders').say).toMatch(/^Yes\. The head is 25,060, with shoulders at 24,900 and 24,905\. Price has closed below the neckline\./);
  });
  it('is not finished before the close that makes it one', () => {
    const early = testMarket('doubleTop').slice(0, 74);
    expect(ask('double-top', early).say).toMatch(/^Not finished\. Two highs/);
  });
  it('is over once price closes beyond its edge', () => {
    const undone = testMarket('doubleTop').slice(0, 74), last = undone.at(-1)!;
    undone.push({ ...last, timestamp: new Date(last.timestamp.getTime() + 900_000), open: last.close, close: 25100, high: 25110 });
    expect(ask('double-top', undone).drawings).toEqual([]);
  });
  it('names the kind of flag', () => {
    expect(on('flag', 'bullFlag').say).toMatch(/^Yes, a bull flag\. A fast rise of 440/);
    expect(on('flag', 'bearFlag').say).toMatch(/^Yes, a bear flag/);
    expect(on('flag', 'pennant').say).toMatch(/^No flag: .* which is a pennant/);
  });
  it('tells a V from a round turn', () => {
    expect(on('turn-shape', 'sharpLow').say).toBe('A V: one sharp low at 24,560, with no base around it.');
    expect(on('turn-shape', 'cup').say).toMatch(/^A round turn/);
  });
});

describe('candle patterns', () => {
  type Rows = Array<[number, number, number, number]>;
  /** The hand-made candles of the plan. */
  const MADE: Array<[StudyId, TestMarket, number, Rows]> = [
    ['hammer', 'sharpLow', 42, [[0, 0.5, -4, 0.4]]], ['shooting-star', 'sharpHigh', 42, [[0, 4, -0.5, -0.4]]],
    ['bullish-engulfing', 'sharpLow', 42, [[0, 0.3, -1.6, -1.3], [-1.5, 2, -1.9, 1.6]]], ['bearish-engulfing', 'sharpHigh', 42, [[0, 1.6, -0.3, 1.3], [1.5, 1.9, -2, -1.6]]],
    ['doji', 'range', 45, [[0, 2, -2, 0.05]]], ['dragonfly-doji', 'sharpLow', 42, [[0, 0.15, -4, 0.05]]], ['gravestone-doji', 'sharpHigh', 42, [[0, 4, -0.15, -0.05]]],
    ['morning-star', 'sharpLow', 41, [[0, 0.3, -4, -3.6], [-3.8, -3.3, -4.8, -4], [-3.8, -0.6, -4, -0.9]]], ['evening-star', 'sharpHigh', 41, [[0, 4, -0.3, 3.6], [3.8, 4.8, 3.3, 4], [3.8, 4, 0.6, 0.9]]],
    ['white-soldiers', 'sharpLow', 44, [[0, 2.3, -0.2, 2], [1.4, 4.2, 1.2, 4], [3.3, 6.2, 3.1, 6]]], ['black-crows', 'sharpHigh', 44, [[0, 0.2, -2.3, -2], [-1.4, -1.2, -4.2, -4], [-3.3, -3.1, -6.2, -6]]],
    ['inside-bar', 'up', 66, [[0, 3, -3, 2], [1.4, 2, -1, -0.4]]], ['outside-bar', 'range', 45, [[0, 1, -1, 0.5], [0.5, 2.6, -2.4, -1.8]]], ['harami', 'sharpLow', 42, [[0, 0.3, -4, -3.6], [-2.6, -1.4, -3, -1.7]]],
    ['marubozu', 'up', 60, [[0, 4.1, -0.05, 4]]], ['tweezer-lows', 'sharpLow', 42, [[0, 0.3, -3, -2], [-2, 0.4, -3, 0.1]]],
  ];
  it.each(MADE)('%s: found on its bars, and named as this candle', (id, market, at, rows) => {
    // Cut right after the pattern: it is the newest one then.
    const candles = testMarket(market, { candles: { at, rows } }).slice(0, at + rows.length);
    const r = ask(id, candles);
    expect(r.drawings, r.say).toMatchObject([{ kind: 'ring', fromTime: candleTime(candles[at]!), toTime: candleTime(candles.at(-1)!) }]);
    expect(r.say).toContain('the newest finished bar');
    expect(r.closer).toBeDefined();
    expect(ask('this-candle', candles).drawings).toHaveLength(1);
  });
  it.each(MADE.filter(([id]) => !['inside-bar', 'outside-bar', 'doji', 'marubozu', 'bullish-engulfing', 'bearish-engulfing'].includes(id)))('%s: not on a chart of ordinary bars', (id) => expect(on(id, 'symmetrical').drawings).toEqual([]));
  it('does not judge a bar that still moves', () => {
    const candles = testMarket('sharpLow', { candles: { at: 42, rows: [[0, 0.5, -4, 0.4]] } }).slice(0, 43);
    expect(ask('hammer', candles, { fresh: 'live', now: new Date(candles.at(-1)!.timestamp.getTime() + 60_000) }).drawings).toEqual([]);
  });
  it('an ordinary bar is described, not named', () => expect(on('this-candle', 'up', { candles: { at: 99, rows: [[0.2, 2.4, 0, 1.4]] } }).say).toMatch(/A rising bar: opened at .*closed at/));
});

describe('levels and lines', () => {
  it('nearest support is the last low that still stands', () => {
    expect(on('nearest-support', 'up').say).toMatch(/^The nearest swing low is 24,900, .* below the last price\. It has turned price once so far\./);
    expect(on('nearest-resistance', 'down').say).toMatch(/^The nearest swing high is 24,700/);
  });
  it('a level that was closed through is no support any more', () => expect(on('nearest-support', 'doubleTop').say).not.toContain('24,800'));
  it('trend lines go through real turns and say how many', () => {
    expect(on('trend-line', 'risingChannel').say).toMatch(/^The line joins the lows at 24,\d+(\.\d+)? and 24,830/);
    expect(on('falling-line', 'fallingChannel').say).toMatch(/^The line joins the highs at 25,\d+(\.\d+)? and 24,770/);
    expect(on('rising-line', 'down').drawings).toEqual([]);
    expect(on('falling-line', 'up').drawings).toEqual([]);
  });
  it('Fibonacci measures the biggest of the newest moves', () => expect(on('fibonacci', 'bullFlag').say).toMatch(/^Measured from 24,5(39|40)[.\d]* to 24,980\. The pullback went to 24,815, which gave back 37\.5% of the move\.$/));
  it('extensions start at the end of the pullback', () => expect(on('fib-extension', 'bullFlag').drawings.filter((d) => d.kind === 'level').map((d) => (d.kind === 'level' ? Math.round(d.price) : 0))).toEqual([24983, 25087, 25255]));
  it('measures the last fall', () => expect(on('measure-fall', 'doubleTop').say).toMatch(/^From 24,998 to 24,[67]\d\d(\.\d+)?: 298(\.\d+)?, or −1\.19%, in \d+ bars\./));
  it('round numbers come from the scale', () => expect(on('round-numbers', 'up').drawings.map((d) => d.label)).toEqual(['24,600', '24,800', '25,000']));
  it('needs enough bars for a best-fit line', () => { expect(ask('regression', testMarket('up').slice(0, 10)).drawings).toEqual([]); expect(on('regression', 'up').drawings).toHaveLength(3); });
  it('a pitchfork stands on three turns', () => expect(on('pitchfork', 'turn').drawings).toHaveLength(4));
  it('last swing high and low', () => expect(on('swing-range', 'turn').say).toBe('Last swing high 24,900, last swing low 24,830. The distance is 70.'));
});

describe('structure', () => {
  it('names the turns', () => {
    expect(on('structure', 'up').drawings.map((d) => d.label)).toEqual(expect.arrayContaining(['HH', 'HL']));
    expect(on('structure', 'up').say).toContain('definition of an uptrend');
    expect(on('structure', 'down').say).toContain('definition of a downtrend');
  });
  it('a break is a close beyond the turn before it', () => {
    const r = on('bos', 'up'), candles = testMarket('up');
    const at = Number(/closed at ([\d,.]+)/.exec(r.say)![1]!.replace(/,/g, ''));
    expect(candles.some((c) => Math.abs(c.close - at) < 0.01)).toBe(true);
    expect(r.say).toContain('above the earlier high');
  });
  it('a change of character goes against the order of the turns', () => {
    expect(on('choch', 'turn').say).toContain('above the last lower high at 24,870');
    expect(on('choch', 'up').drawings).toEqual([]);
  });
  it('range: only where both sides are flat', () => expect(on('trading-range', 'range').say).toMatch(/between 24,698 and 24,902/));
  it('break and retest', () => {
    expect(on('break-retest', 'breakout').say).toMatch(/^Price closed above 24,\d+(\.\d+)?, came back to 24,905, and turned up/);
    expect(on('break-retest', 'range').drawings).toEqual([]);
    expect(on('failed-retest', 'doubleTop', { candles: { at: 88, rows: [[0, 1, -1, 0.4], [0.4, 4.6, 0, 1], [1, 1.4, -2.4, -2]] } }).say).toMatch(/^Support at 24,800 broke/);
  });
  it('a breakout that was taken back', () => {
    expect(on('false-breakout', 'range', { candles: { at: 82, rows: [[-0.4, 3.4, -0.6, 2.8], [2.8, 3, -1.6, -1.4]] } }).say).toMatch(/So the break did not hold\.$/);
    expect(on('false-breakout', 'up').drawings).toEqual([]);
  });
});

describe('zones', () => {
  it('demand and supply are the pause before a fast move', () => {
    expect(on('demand', 'sharpLow', { candles: { at: 41, rows: [[0, 0.6, -1.2, -0.5], [-0.5, 0.4, -1.4, 0.1], [0.1, 5, 0, 4.6]] } }).drawings).toHaveLength(2);
    expect(on('supply', 'sharpHigh', { candles: { at: 41, rows: [[0, 1.2, -0.6, 0.5], [0.5, 1.4, -0.4, -0.1], [-0.1, 0, -5, -4.6]] } }).drawings).toHaveLength(2);
    expect(on('demand', 'range').drawings).toEqual([]);
  });
  it('order block: the last bar the other way', () => expect(on('order-block', 'impulse', { candles: { at: 38, rows: [[0, 0.4, -2, -1.6], [-1.6, 6.4, -1.8, 6], [6, 9, 5.6, 8.6]] } }).say).toMatch(/^The last falling bar before the fast rise/));
  it('equal highs that still stand', () => { expect(on('liquidity', 'doubleTop').say).toMatch(/^Two highs only 2 apart/); expect(on('liquidity', 'up').drawings).toEqual([]); });
  it('a sweep passes a low by a little and comes back', () => { expect(on('sweep', 'sweep').say).toContain('reached 24,640'); expect(on('sweep', 'doubleTop').drawings).toEqual([]); });
  it('where price is in its range', () => expect(on('premium-discount', 'turn').say).toMatch(/^The range of the newest 100 bars is 24,660 to 25,060\. The last price sits at \d+% of it\.$/));
  it('a zone that changed sides', () => expect(on('breaker', 'doubleTop').say).toContain('24,800 held once and then broke'));
});

describe('volume', () => {
  it('finds the bar that stands out', () => { expect(on('volume-spike', 'sharpLow', { volume: { 42: 5.5 } }).say).toMatch(/^The bar 57 bars ago traded \d\.\d times/); });
  it('VWAP from the low starts at the low and is an average of the bars since', () => {
    const r = on('vwap-low', 'turn'), curve = r.drawings.find((d) => d.kind === 'curve')!, candles = testMarket('turn');
    expect(curve.points[0]!.time).toBe(candleTime(candles[84]!));
    const since = candles.slice(84), last = curve.points.at(-1)!.price;
    expect(last).toBeGreaterThan(Math.min(...since.map((c) => c.low)));
    expect(last).toBeLessThan(Math.max(...since.map((c) => c.high)));
  });
  it('a value area holds the busiest price and at least 70% of the volume', () => {
    const r = on('value-area', 'range'), profile = r.drawings.find((d) => d.kind === 'profile')!;
    const all = profile.rows.reduce((s, x) => s + x.share, 0), inside = profile.rows.filter((x) => x.inside).reduce((s, x) => s + x.share, 0);
    expect(inside / all).toBeGreaterThanOrEqual(0.7);
    expect(profile.rows.find((x) => x.share === 1)!.inside).toBe(true);
  });
  it.each(['volume-spike', 'vwap-low', 'value-area', 'profile-move', 'breakout-volume'] as const)('%s says so when a market sends no volume', (id) => {
    const r = ask(id, testMarket('range').map((c) => ({ ...c, volume: 0 })));
    expect(r).toMatchObject({ drawings: [], say: expect.stringContaining('no volume') });
  });
  it('divergence needs price and RSI to part', () => {
    const candles = testMarket('risingWedge'), falling = candles.map((_, i) => 90 - i * 0.4), rising = candles.map((_, i) => 30 + i * 0.4);
    expect(ask('divergence', candles, { lines: { rsi: { RSI: falling } } }).say).toMatch(/^Yes\. Price made a higher high, while RSI went from/);
    expect(ask('divergence', candles, { lines: { rsi: { RSI: rising } } }).drawings).toEqual([]);
  });
});

describe('the Indian market day', () => {
  const candles = testMarket('turn'), y = candles.slice(50, 75), t = candles.slice(75);
  const high = (c: Candle[]) => Math.max(...c.map((x) => x.high)), low = (c: Candle[]) => Math.min(...c.map((x) => x.low));
  it('the day before, by the dates of the bars', () => expect(on('previous-day', 'turn').drawings).toMatchObject([{ kind: 'zone' }, { price: high(y) }, { price: low(y) }]));
  it('CPR from high, low and close', () => expect(on('cpr', 'turn').drawings[1]).toMatchObject({ kind: 'level', price: (high(y) + low(y) + y.at(-1)!.close) / 3 }));
  it('the first half hour is two bars of 15 minutes', () => expect(on('opening-range', 'turn').drawings[1]).toMatchObject({ price: high(t.slice(0, 2)) }));
  it('gaps at the open', () => {
    expect(on('opening-gap', 'up', { gap: [75, 110] }).say).toMatch(/^Today opened at .*, 110 above the close before it\.$/);
    expect(on('opening-gap', 'down', { gap: [75, -110] }).say).toMatch(/^Today opened at .* below the close before it\.$/);
    expect(on('opening-gap', 'up').say).toContain('There was no gap');
    expect(on('opening-gap-filled', 'doubleTop', { gap: [75, 90] }).say).toMatch(/^Yes, in the bar that began \d+ minutes after the open\.$/);
    expect(on('opening-gap-filled', 'up', { gap: [75, 300] }).say).toMatch(/^Not yet\./);
  });
  it('splits at 10:15 and 14:30', () => expect(on('day-parts', 'turn').drawings.map((d) => d.label)).toEqual(['First hour', 'Middle', 'Last hour']));
  it('a market that never closes has no opening', () => { for (const id of ['opening-range', 'opening-gap', 'day-parts'] as const) expect(on(id, 'turn', {}, { venue: 'BINANCE' })).toMatchObject({ drawings: [], say: expect.stringContaining('other hours') }); });
  it('daily bars are too long for a look inside the day', () => {
    const daily = testMarket('turn').map((c, i) => ({ ...c, timestamp: new Date(Date.UTC(2026, 6, 1 + i)) }));
    for (const id of ['previous-day', 'cpr', 'opening-range', 'opening-gap', 'day-parts', 'since-yesterday', 'morning'] as const) expect(ask(id, daily), id).toMatchObject({ drawings: [], say: expect.stringContaining('shorter than a day') });
  });
  it('expiry comes from the contract, never from the weekday', () => {
    expect(on('expiry', 'turn').drawings).toEqual([]);
    expect(on('expiry', 'turn', {}, { facts: { expiry: new Date('2026-12-24T12:00:00+05:30') } }).drawings[0]).toMatchObject({ kind: 'mark', time: candleTime(candles[75]!) });
    expect(on('expiry', 'turn', {}, { facts: { expiry: new Date('2026-12-29T12:00:00+05:30') } })).toMatchObject({ drawings: [], say: expect.stringContaining('29 December') });
  });
  it('strikes with the most open contracts', () => expect(on('open-interest', 'range', {}, { facts: { strikes: [{ strike: 24700, calls: 5, puts: 90 }, { strike: 24900, calls: 80, puts: 4 }] } }).say).toMatch(/call contracts are open at 24,900 and the most put contracts at 24,700/));
  it('news stands at the bar of its time, and claims no cause', () => {
    const r = on('news', 'sharpLow', {}, { facts: { news: [{ title: 'RBI keeps the rate', at: new Date(candles[42]!.timestamp.getTime() + 60_000) }, { title: 'Old', at: new Date('2020-01-01') }] } });
    expect(r.drawings).toMatchObject([{ kind: 'mark', time: candleTime(candles[42]!) }]);
    expect(r.say).toContain('does not mean one caused the other');
  });
});

describe('walkthroughs', () => {
  const candles = testMarket('turn'), at = (i: number) => candles[i]!.timestamp;
  it('explains a chart in the order it is drawn', () => { expect(on('explain', 'turn').drawings.length).toBeGreaterThan(1); expect(on('explain', 'range').say).toContain('moves sideways'); });
  it('tells the story of a break', () => expect(on('breakdown', 'doubleTop').say).toMatch(/^Support at 24,800 held, then a bar closed below it/));
  it('own paper trades, only of today', () => {
    const fills = [{ side: 'buy' as const, at: at(79), price: 100 }, { side: 'sell' as const, at: at(90), price: 101 }, { side: 'buy' as const, at: at(10), price: 90 }];
    expect(on('my-trades', 'turn', {}, { facts: { fills } }).say).toMatch(/^2 paper trades today\. .*\+1\.00% your way over 11 bars/);
    expect(on('my-trades', 'turn', {}, { facts: { fills: [] } }).say).toContain('no paper trades');
    expect(on('my-trades', 'turn').say).toContain('cannot read');
  });
  it('a trade belongs to the chart of its own instrument only', () => {
    expect(isOnChart('RELIANCE', 'RELIANCE')).toBe(true);
    expect(isOnChart('NIFTY:20261231:24300:CE', 'NIFTY 24300 CE')).toBe(true);
    expect(isOnChart('NIFTY:20261231:24300:CE', 'NIFTY')).toBe(false);
    expect(isOnChart('NIFTY:20261231:24300:PE', 'NIFTY 24300 CE')).toBe(false);
  });
  it('a rule that was passed, and the trades after it', () => {
    const rule = { name: 'daily loss limit', at: at(78) };
    expect(on('rule-break', 'turn', {}, { facts: { rule, fills: [{ side: 'buy', at: at(82), price: 1 }] } }).say).toMatch(/daily loss limit here, and traded this instrument once more/);
    expect(on('rule-break', 'turn', {}, { facts: { rule: null } }).say).toContain('not gone past a rule');
  });
  it('a lesson uses a price that really turned the market more than once', () => { expect(on('lesson', 'range').say).toContain('3 times'); expect(on('lesson', 'down').drawings).toEqual([]); });
  it('compares rallies', () => expect(on('compare-moves', 'up').say).toBe('The first rally was 260 in 14 bars. The second was 270 in 16 bars.'));
  it('hides real bars, and says how many', () => expect(on('replay', 'breakout')).toMatchObject({ replayFrom: 50 }));
});

describe('every study on every test market', () => {
  it('answers in words, never breaks, and never speaks of buying, selling or the future', () => {
    for (const id of STUDY_IDS) for (const m of TEST_MARKETS) {
      const r = on(id, m);
      expect(r.say.length, `${id} on ${m}`).toBeGreaterThan(10);
      expect(r.say, `${id} on ${m}`).not.toMatch(/\b(buy|sell|target|entry|will (rise|fall|go)|NaN|undefined|Infinity|null)\b/i);
      for (const d of r.drawings) expect(d, `${id} on ${m}`).toMatchObject({ tag: 'study', source: id });
      expect(new Set(r.drawings.map((d) => d.id)).size, `${id} on ${m}: ids`).toBe(r.drawings.length);
    }
  });
});
