import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeMarketIntel, rankedUniverse, type MarketIntelOk } from './market-intel';
import { STAGE_SLOTS, type StageBar, type StageRow } from './stage';
import { baselineOf, buildMotion, commonSlot, exitsOf, openingOf, readBaseline, type Baseline, type MotionStock } from './motion';
import { MotionService } from './motion.service';
import type { Candle } from './structure-engine';

// Hand-built markets: made-up symbols and prices, answers worked out by hand.
const at = (hhmm: string, day = '2026-12-22') => Date.parse(`${day}T${hhmm}:00+05:30`);
const flat = (slot: number, c: number, v = 100): StageBar => [slot, c, c, c, c, v];
/** One candle a slot from `closes`, high and low one rupee away. */
const bars = (closes: (number | null)[], v = 100): StageBar[] => closes.flatMap((c, i): StageBar[] => (c === null ? [] : [[i, c, c + 1, c - 1, c, v]]));
const NOW = at('10:32');

const quote = (symbol: string, over: Record<string, unknown> = {}) => ({
  instrumentId: `id-${symbol}`, symbol, displayName: `${symbol} Ltd`, ltp: 102, previousClose: 100, open: 101, high: 103, low: 99,
  volume: 10, session: '2026-12-22', updatedAt: new Date(NOW - 5_000).toISOString(), ...over,
});
const row = (symbol: string, b: StageBar[], session = '2026-12-22'): StageRow => ({ symbol, session, lastClosedAt: new Date(at('09:15') + b[b.length - 1][0] * 300_000), scannedAt: new Date(NOW), bars: b });
const base = (over: Partial<Baseline> = {}): Baseline => ({ session: '2026-12-22', day: '2026-12-21', high: 104, low: 96, close: 100, usual: new Array(STAGE_SLOTS).fill(50), sessions: 5, ...over });

function build(rows: StageRow[], baselines: Record<string, Baseline> = {}, extra: { quotes?: unknown[]; sectors?: [string, string][]; nifty?: { previousClose: number } } = {}) {
  const feed = { marketOpen: true, stocks: extra.quotes ?? rows.filter((r) => r.symbol !== 'NIFTY').map((r) => quote(r.symbol)), indices: [], sectors: [] };
  return buildMotion(computeMarketIntel(feed, new Date(NOW), '2026-12-22') as MarketIntelOk, rankedUniverse(feed), rows, [], new Map(Object.entries(baselines)), {
    scanOn: true, paused: false, now: NOW, sectorOf: new Map(extra.sectors ?? []), nifty: extra.nifty ?? null,
  });
}

afterEach(() => vi.unstubAllEnvs());

describe('a range is left by a close, not by a touch', () => {
  it('names each exit and each way back, with the volume against the candles before it', () => {
    // 100 to 110. Slot 1 touches 111 and closes inside; slot 2 closes above; 3 stays; 4 is back; 5 leaves below.
    const b: StageBar[] = [[0, 105, 109, 101, 105, 100], [1, 105, 111, 104, 108, 100], [2, 108, 113, 108, 112, 300], [3, 112, 114, 111, 113, 100], [4, 113, 113, 105, 106, 100], [5, 106, 106, 98, 99, 70]];
    expect(exitsOf(b, 110, 100, 0)).toEqual([[2, 1, 3], [4, 0, 0.67], [5, -1, 0.5]]);
  });
  it('a close on the edge is still inside, and straight from above to below is one exit', () => {
    expect(exitsOf([flat(0, 110), flat(1, 100), flat(2, 111), flat(3, 99)], 110, 100, 0)).toEqual([[2, 1, 1], [3, -1, 1]]);
  });
  it('without any volume before it there is no comparison', () => {
    expect(exitsOf([flat(0, 111, 5)], 110, 100, 0)).toEqual([[0, 1, null]]);
    expect(exitsOf([flat(0, 105, 0), flat(1, 111, 5)], 110, 100, 0)).toEqual([[1, 1, null]]);
  });
});

describe('the opening range', () => {
  const day = bars([100, 102, 101, 99, 100, 103, 104, 105, 100, 95]);
  it('is the high and low of the first 30 or 15 minutes, and only later candles can leave it', () => {
    expect(openingOf(day, 6, 9)).toEqual({ high: 104, low: 98, exits: [[7, 1, 1], [8, 0, 1], [9, -1, 1]] });
    expect(openingOf(day, 3, 9)).toEqual({ high: 103, low: 99, exits: [[6, 1, 1], [8, 0, 1], [9, -1, 1]] });
  });
  it('is not known when one of its candles is missing, also the very first one', () => {
    expect(openingOf(bars([null, 102, 101, 99, 100, 103, 104]), 6, 6)).toEqual({ missing: 0 });
    expect(openingOf(bars([100, 102, null, 99, 100, 103, 104]), 6, 6)).toEqual({ missing: 2 });
    // A gap after the first 15 minutes takes only the longer range away.
    expect(openingOf(bars([100, 102, 101, null, 100, 103, 104]), 3, 6)).toMatchObject({ high: 103, low: 99 });
    expect(openingOf(bars([100, 102, 101, null, 100, 103, 104]), 6, 6)).toEqual({ missing: 3 });
  });
  it('is still being measured until its last candle has closed', () => {
    expect(openingOf(bars([100, 102]), 6, 1)).toEqual({ forming: true, high: 103, low: 99 });
    expect(openingOf(bars([100, null, 101]), 6, 2)).toEqual({ missing: 1 });
  });
});

describe('the day before and the usual volume', () => {
  const session = (day: string, close: number, v: number, n = 75): Candle[] => Array.from({ length: n }, (_, i) => ({ t: at('09:15', day) + i * 300_000, o: close, h: close + 2, l: close - 3, c: close, v }));
  const days = ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21'];
  it('on a Monday it is Friday, and candles of the session itself are not in it', () => {
    const raw = [...session('2026-12-17', 90, 10), ...session('2026-12-18', 100, 20), ...session('2026-12-21', 500, 9_999, 4)];
    const b = baselineOf(raw, '2026-12-21', at('09:40', '2026-12-21'))!;
    expect(b).toMatchObject({ session: '2026-12-21', day: '2026-12-18', high: 102, low: 97, close: 100, sessions: 2 });
    // Two earlier sessions are too few for a usual volume.
    expect(b.usual.every((v) => v === null)).toBe(true);
  });
  it('averages the volume of each candle over the earlier sessions', () => {
    const b = baselineOf(days.flatMap((d, i) => session(d, 100, (i + 1) * 10)), '2026-12-22', NOW)!;
    expect([b.usual[0], b.usual[74], b.sessions, b.usual.length]).toEqual([25, 25, 4, 75]);
  });
  it('a part of a day is no day before', () => {
    expect(baselineOf([...session('2026-12-18', 100, 10), ...session('2026-12-21', 100, 10, 40)], '2026-12-22', NOW)).toBeNull();
    expect(baselineOf([], '2026-12-22', NOW)).toBeNull();
  });
  it('a stored row of another session, or one that is not whole, is not used', () => {
    expect(readBaseline(base(), '2026-12-22')).toEqual(base());
    for (const bad of [null, base({ session: '2026-12-21' }), base({ high: 0 }), base({ high: 90 }), base({ usual: [1, 2] }), base({ usual: new Array(75).fill('x') as never })]) expect(readBaseline(bad, '2026-12-22')).toBeNull();
  });
});

describe('the moment of the pictures', () => {
  it('moves on when nearly all stocks have the next candle, and one that stopped does not hold it back', () => {
    expect(commonSlot([])).toBeNull();
    expect(commonSlot([5, 5, 5, 5, 5, 5, 5, 5, 5, 6])).toBe(5);
    expect(commonSlot([6, 6, 6, 6, 6, 6, 6, 6, 6, 5])).toBe(6);
    expect(commonSlot([6, 6, 6, 6, 6, 6, 6, 6, 6, 1])).toBe(6);
  });
  it('every stock stands at the same candle, and a late one is marked', () => {
    const long = bars(Array.from({ length: 15 }, (_, i) => 100 + i));
    const rows = [...Array.from({ length: 9 }, (_, i) => row(`S${i}`, long.slice(0, 14))), row('AHEAD', long), row('LATE', long.slice(0, 8))];
    const out = build(rows);
    const of = (s: string) => out.stocks.find((x) => x.symbol === s) as MotionStock;
    expect(out.asOf).toBe(13);
    expect([of('AHEAD').closes.length, of('AHEAD').closes[13]]).toEqual([14, 113]);
    expect([of('LATE').behind, of('LATE').closes[7], of('LATE').closes[8], of('S1').behind]).toEqual([true, 107, null, false]);
  });
});

describe('the answer', () => {
  it('names every stock it leaves out, with the reason', () => {
    const out = build([row('AAA', bars([100, 101])), row('OLD', bars([100]), '2026-12-21')], {}, { quotes: [quote('AAA'), quote('OLD'), quote('NONE')] });
    expect(out.stocks.map((s) => s.symbol)).toEqual(['AAA']);
    expect(out.left).toEqual([{ symbol: 'OLD', reason: 'older_session' }, { symbol: 'NONE', reason: 'not_scanned' }]);
  });

  it('before the first candle there is no moment and nothing is drawn', () => {
    const out = build([row('AAA', bars([100]), '2026-12-21')]);
    expect([out.asOf, out.stocks, out.tide.counts, out.busy, out.money]).toEqual([null, [], [], { sessions: null, stocks: [] }, { crore: 0, sectors: [] }]);
  });

  it('yesterday’s range counts from the first candle, and a new price basis is not a breakout', () => {
    const out = build([row('AAA', bars([105, 100])), row('SPLIT', bars([100, 101])), row('NEW', bars([100, 101]))], { AAA: base(), SPLIT: base({ high: 208, low: 192, close: 200 }) });
    const before = Object.fromEntries(out.stocks.map((s) => [s.symbol, s.before]));
    expect(before.AAA).toEqual({ day: '2026-12-21', high: 104, low: 96, exits: [[0, 1, null], [1, 0, 1]] });
    expect([before.SPLIT, before.NEW]).toEqual([{ unavailable: 'adjusted' }, { unavailable: 'no_day' }]);
  });

  it('adds up rupees by sector and 15 minutes', () => {
    // 1 crore a candle at 100 rupees and 100,000 shares.
    const rich = Array.from({ length: 4 }, (_, i): StageBar => [i, 100, 100, 100, 100, 100_000]);
    const poor = Array.from({ length: 4 }, (_, i): StageBar => [i, 100, 100, 100, 110, 0]);
    const out = build([row('AAA', rich), row('BBB', rich), row('CCC', poor)], {}, { sectors: [['AAA', 'Banks'], ['BBB', 'Banks']] });
    expect(out.money.crore).toBe(8);
    expect(out.money.sectors).toEqual([
      { name: 'Banks', of: 2, crore: 8, parts: [6, 2], changePct: 0, stocks: [{ symbol: 'AAA', crore: 4, changePct: 0 }, { symbol: 'BBB', crore: 4, changePct: 0 }] },
      { name: 'Other', of: 1, crore: 0, parts: [0, 0], changePct: 0, stocks: [{ symbol: 'CCC', crore: 0, changePct: 10 }] },
    ]);
  });

  it('the smallest sectors flow together, and no rupee is lost', () => {
    const rows = Array.from({ length: 15 }, (_, i) => row(`S${i}`, [[0, 100, 100, 100, 100, 100_000 * (i + 1)]]));
    const { sectors, crore } = build(rows, {}, { sectors: rows.map((r, i): [string, string] => [r.symbol, `Sector ${i}`]) }).money;
    expect([sectors.length, sectors[0].name, sectors[11].name, sectors[11].of]).toEqual([12, 'Sector 14', 'Other', 4]);
    expect(sectors.reduce((s, x) => s + x.crore, 0)).toBe(crore);
  });

  it('the tide counts above, below and at yesterday’s close, and a missing candle is in none', () => {
    const out = build([row('AAA', bars([101, 99])), row('BBB', bars([100, 98])), row('CCC', bars([null, 102]))]);
    expect(out.tide).toEqual({ counts: [[1, 0, 1], [1, 2, 0]], nifty: null });
    const withIndex = build([row('AAA', bars([101, 99])), row('NIFTY', bars([20_200, 19_900]))], {}, { nifty: { previousClose: 20_000 } });
    expect(withIndex.tide.nifty).toEqual([1, -0.5]);
    expect(withIndex.stocks.map((s) => s.symbol)).toEqual(['AAA']);
  });

  it('the busy ones are found by volume alone, whichever way the price went', () => {
    const b = (last: number, v: number): StageBar[] => [flat(0, 100, 50), flat(1, last, v)];
    const out = build([row('CALM', b(100, 50)), row('UP', b(102, 150)), row('DOWN', b(97, 400)), row('NOBASE', b(120, 9_999))], { CALM: base(), UP: base(), DOWN: base({ sessions: 4 }) });
    expect(out.busy.stocks.map((s) => [s.symbol, s.ratio, s.movePct])).toEqual([['DOWN', 8, -3], ['UP', 3, 2]]);
    expect(out.busy.stocks[0].hour).toEqual([[0, 100, 50, 50], [1, 97, 400, 50]]);
    expect(out.busy.sessions).toBe(4);
  });

  it('carries nothing that could be read as a trade', () => {
    const text = JSON.stringify(build([row('AAA', bars([100, 102, 101, 99, 100, 103, 104, 105]))], { AAA: base() }));
    expect(text).not.toMatch(/entry|stopLoss|"stop|target|score|strike|lot"|buy|sell|signal|lean/i);
  });
});

describe('the service', () => {
  const sectors = { sectorOf: async () => new Map([['AAA', 'Banks']]) };
  const feed = { marketOpen: true, stocks: [quote('AAA')], indices: [{ symbol: 'NIFTY', previousClose: 20_000, session: '2026-12-22' }], sectors: [] };
  const market = { compute: async (now: Date) => ({ intel: computeMarketIntel(feed, now, '2026-12-22'), feed }), feed: async () => feed };
  const read = () => ({ rows: [row('AAA', bars([100, 105])), row('NIFTY', bars([20_100, 20_200]))], snaps: [], records: [], paused: false });

  it('works the answer out once for one read of the store, and again for the next', async () => {
    const [one, two] = [read(), read()];
    const stage = { read: vi.fn().mockResolvedValueOnce(one).mockResolvedValueOnce(one).mockResolvedValue(two) };
    const findMany = vi.fn(async () => [{ symbol: 'AAA', ...base() }]);
    const svc = new MotionService({ stageBaseline: { findMany } } as never, market as never, sectors as never, stage as never);
    const [a, b, c] = [await svc.motion(new Date(NOW)), await svc.motion(new Date(NOW)), await svc.motion(new Date(NOW))];
    expect(b).toBe(a);
    expect(c).not.toBe(a);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(a).toMatchObject({ status: 'ok', asOf: 1, tide: { nifty: [0.5, 1] } });
  });

  it('an index quote of another day gives no line, because its previous close is that of another day', async () => {
    const late = { ...feed, indices: [{ symbol: 'NIFTY', previousClose: 19_000, session: '2026-12-21' }] };
    const svc = new MotionService({ stageBaseline: { findMany: async () => [] } } as never, { compute: async (now: Date) => ({ intel: computeMarketIntel(late, now, '2026-12-22'), feed: late }) } as never, sectors as never, { read: async () => read() } as never);
    expect(await svc.motion(new Date(NOW))).toMatchObject({ asOf: 1, tide: { nifty: null } });
  });

  it('a database without the new table still has every picture that does not need it', async () => {
    const svc = new MotionService({ stageBaseline: { findMany: async () => { throw new Error('relation "StageBaseline" does not exist'); } } } as never, market as never, sectors as never, { read: async () => read() } as never);
    const out = (await svc.motion(new Date(NOW))) as ReturnType<typeof build>;
    expect(out.stocks[0].before).toEqual({ unavailable: 'no_day' });
    expect(out.busy).toEqual({ sessions: null, stocks: [] });
    expect(out.tide.counts).toHaveLength(2);
  });

  it('shows nothing where market data may not be shown', async () => {
    vi.stubEnv('WORKSTATION_MARKET_DISPLAY', 'off');
    const query = vi.fn();
    const svc = new MotionService({ $queryRaw: query } as never, { compute: async () => ({ intel: { status: 'disabled', reason: 'display_not_permitted' }, feed: null }) } as never, sectors as never, {} as never);
    expect(await svc.motion()).toEqual({ status: 'disabled', reason: 'display_not_permitted' });
    expect(await svc.calm()).toEqual({ status: 'disabled', reason: 'display_not_permitted' });
    expect(query).not.toHaveBeenCalled();
  });
});
