import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeMarketIntel, rankedUniverse, type MarketIntelOk } from './market-intel';
import { buildStage, pathOf, profileOf, readBars, sessionBars, stageHistory, stageSlot, type StageBar, type StageRecord, type StageRow } from './stage';
import { StageService } from './stage.service';
import { STRUCTURE_RULES_VERSION, type Candle } from './structure-engine';
import type { SnapshotRow } from './structure-view';

// Hand-built fixtures: made-up symbols and prices.
const at = (hhmm: string, day = '2026-12-22') => Date.parse(`${day}T${hhmm}:00+05:30`);
const k = (t: number, o: number, c: number, v = 100): Candle => ({ t, o, c, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, v });
const NOW = at('10:00');

const quote = (symbol: string, over: Record<string, unknown> = {}) => ({
  instrumentId: `id-${symbol}`, symbol, displayName: `${symbol} Ltd`, ltp: 102, previousClose: 100, open: 101, high: 103, low: 99,
  volume: 10, session: '2026-12-22', updatedAt: new Date(NOW - 5_000).toISOString(), ...over,
});
const feed = (stocks: unknown[]) => ({ marketOpen: true, stocks, indices: [], sectors: [] });
const row = (symbol: string, over: Partial<StageRow> = {}): StageRow => ({
  symbol, session: '2026-12-22', lastClosedAt: new Date(at('09:20')), scannedAt: new Date(NOW),
  bars: [[0, 100, 102, 99, 101, 50], [1, 101, 104, 100, 103, 70]], ...over,
});
const side = (over: Record<string, unknown> = {}) => ({
  vwap: true, ob: 'fresh', bos: true, fvg: 'open', sweep: false, retest: 0, zoneFormedAt: at('09:30'),
  state: { key: 'fresh-untested', label: 'Fresh zone, untested' }, working: [], ...over,
});
const quiet = side({ vwap: false, ob: 'none', bos: false, fvg: 'none', zoneFormedAt: null, state: { key: 'no-zone', label: 'No active zone' } });
const snap = (symbol: string): SnapshotRow => ({
  symbol, ruleVersion: STRUCTURE_RULES_VERSION, lastClosedAt: new Date(at('09:50')), scannedAt: new Date(NOW), evidence: { bull: side(), bear: quiet },
});

function build(stocks: unknown[], rows: StageRow[], snaps: SnapshotRow[] = [], scanOn = true) {
  const f = feed(stocks);
  return buildStage(computeMarketIntel(f, new Date(NOW), '2026-12-22') as MarketIntelOk, rankedUniverse(f), rows, snaps, { scanOn, paused: false, now: NOW });
}

afterEach(() => vi.unstubAllEnvs());

const sectors = { sectorOf: async () => new Map([['AAA', 'Healthcare']]) };

describe('stage bars', () => {
  it('keeps only the newest regular session, closed candles, on the 5-minute grid', () => {
    expect([stageSlot(at('09:15')), stageSlot(at('15:25')), stageSlot(at('15:30')), stageSlot(at('09:10')), stageSlot(at('09:17'))]).toEqual([0, 74, null, null, null]);
    const s = sessionBars([k(at('15:25', '2026-12-21'), 90, 91), k(at('09:20'), 101, 103), k(at('09:15'), 100, 101), k(at('09:55'), 1, 1.5)], at('09:58'))!;
    // 09:55 is still forming at 09:58; yesterday's candle is another session.
    expect(s).toEqual({ session: '2026-12-22', lastClosedAt: at('09:20'), bars: [[0, 100, 102, 99, 101, 100], [1, 101, 104, 100, 103, 100]] });
    expect(sessionBars([], NOW)).toBeNull();
    // Before today's first candle closes, the last session stands under its own date.
    expect(sessionBars([k(at('15:25', '2026-12-21'), 90, 91)], at('09:16'))!.session).toBe('2026-12-21');
  });

  it('rejects a stored row that is malformed rather than drawing part of it', () => {
    const ok: StageBar[] = [[0, 1, 2, 0.5, 1, 0], [3, 1, 2, 0.5, 1, 0]];
    expect(readBars(ok)).toEqual(ok);
    for (const bad of [null, [], [[0, 1, 2]], [[0, 1, 2, 0.5, 'x', 0]], [ok[1], ok[0]], [[75, 1, 2, 0.5, 1, 0]]]) expect(readBars(bad)).toBeNull();
  });

  it('leaves a missing candle as a gap and conserves volume in the shape', () => {
    expect(pathOf([[0, 1, 1, 1, 101, 1], [2, 1, 1, 1, 98.5, 1]], 100)).toEqual([1, null, -1.5]);
    const p = profileOf([[0, 100, 110, 100, 110, 700], [1, 110, 110, 100, 100, 300]])!;
    // Both candles cover every band, so each band is split 7 to 3.
    expect(p.rising.every((x) => x === 700) && p.falling.every((x) => x === 300)).toBe(true);
    // A narrow candle beside a wide one stays in its own band.
    const n = profileOf([[0, 100, 114, 100, 114, 1400], [1, 100.5, 100.6, 100.4, 100.5, 900]])!;
    expect(n.rising).toEqual([1000, ...new Array(13).fill(100)]);
    expect(profileOf([[0, 1, 2, 1, 2, 0]])).toBeNull();
    expect(profileOf([[0, 5, 5, 5, 5, 9]])!.rising[0]).toBe(1000);
  });
});

describe('stage response', () => {
  it('gives every ranked stock a path or a reason, and every other row an exclusion', () => {
    const out = build(
      [quote('AAA'), quote('BBB'), quote('CCC'), quote('DDD', { ltp: 100 }), quote('EEE'), quote('FFF', { ltp: null }), quote('GGG', { session: '2026-12-19' }), quote('ZOMATO')],
      [row('AAA'), row('CCC', { session: '2026-12-21' }), row('EEE', { bars: 'broken' })],
    );
    expect(out.stocks.map((s) => [s.symbol, s.history.status === 'ok' ? s.history.path : s.history.reason])).toEqual([
      ['AAA', [1, 3]], ['BBB', 'not_scanned'], ['CCC', 'older_session'], ['DDD', 'not_scanned'], ['EEE', 'unreadable'],
    ]);
    expect(out.stocks.find((s) => s.symbol === 'DDD')!.changePct).toBe(0);
    expect(out.excluded).toEqual([
      { symbol: 'ZOMATO', reason: 'legacy_alias' }, { symbol: 'FFF', reason: 'no_price' }, { symbol: 'GGG', reason: 'older_session' },
    ]);
    expect(out.scan).toMatchObject({ enabled: true, withHistory: 1 });
    expect(build([quote('AAA')], [], [], false).stocks[0].history).toEqual({ status: 'unavailable', reason: 'scan_off' });
  });

  it('says why a stock has no path, from what the scan recorded', () => {
    const why = (unavailable?: string, r?: StageRow) => {
      const scanned = unavailable ? ({ symbol: 'AAA', ruleVersion: 'x', lastClosedAt: null, scannedAt: new Date(NOW), evidence: { unavailable } } as never) : undefined;
      const h = stageHistory(r, '2026-12-22', 100, { scanOn: true, marketOpen: false, now: NOW, scanned });
      return h.status === 'ok' ? 'ok' : h.reason;
    };
    expect([why(), why('candles_unreachable'), why('no_closed_candles')]).toEqual(['not_scanned', 'candles_unreachable', 'no_candles']);
    const old = row('AAA', { session: '2026-12-21' });
    expect([why(undefined, old), why('candles_unreachable', old), why('candles_unreachable', row('AAA'))]).toEqual(['older_session', 'candles_unreachable', 'ok']);
  });

  it('marks a path that stops early, with the market open or closed', () => {
    const one = { bars: [[74, 1, 2, 0.5, 1, 1]] };
    const h = (lastAt: string, marketOpen: boolean, over = {}) => {
      const r = stageHistory(row('AAA', { lastClosedAt: new Date(at(lastAt)), ...over }), '2026-12-22', 100, { scanOn: true, marketOpen, now: NOW });
      return r.status === 'ok' && r.behind;
    };
    expect([h('09:50', true), h('09:20', true), h('09:20', false), h('15:25', false, one)]).toEqual([false, true, true, false]);
  });

  it('states the setup in words with checks held, and never a level', () => {
    const [s] = build([quote('AAA')], [row('AAA')], [snap('AAA')]).stocks;
    expect(s.setup.bull).toMatchObject({ state: 'Waiting for retest', total: 10, stale: false });
    expect(s.setup.bull!.held).toBeLessThanOrEqual(s.setup.bull!.assessed);
    // Price broke structure upward, so nothing stands on the other side.
    expect(s.setup.bear).toBeNull();
    expect(JSON.stringify(s)).not.toMatch(/vwap|zone|entry|stop|target/i);
    // Only exchange facts, history and setup: a new field has to be added here on purpose.
    expect(Object.keys(s).sort()).toEqual(['changePct', 'high', 'history', 'low', 'ltp', 'name', 'open', 'previousClose', 'sector', 'setup', 'symbol', 'volumeRatio']);
  });
});

describe('a card says what its record says', () => {
  const marks = (over: Record<string, string>) => ['board_rank', 'vwap_side', 'latest_bos', 'zone_unbroken', 'impulse_gap', 'recent_sweep', 'zone_fresh', 'sector_agrees', 'timeframes_agree', 'volume_participation'].map((key) => ({ key, label: key, detail: '', result: over[key] ?? 'pass' }));
  const card = (records: StageRecord[], snaps = [snap('AAA')]) => {
    const f = feed([quote('AAA')]);
    return buildStage(computeMarketIntel(f, new Date(NOW), '2026-12-22') as MarketIntelOk, rankedUniverse(f), [row('AAA')], snaps, { scanOn: true, paused: false, now: NOW, records }).stocks[0].setup;
  };
  const record = (state: string, over: Partial<StageRecord> = {}): StageRecord => ({ symbol: 'AAA', side: 'bull', state, checks: marks({ recent_sweep: 'fail', sector_agrees: 'not_assessed' }), candleAt: new Date(at('09:45')), ...over });

  it('takes the open record before the latest scan, with its marks in order', () => {
    expect(card([record('retest_in_progress')]).bull).toMatchObject({ state: 'Retest in progress', held: 8, assessed: 9, total: 10, marks: '11111' + '01-11' });
  });
  it('takes the scan when the last record is closed, and the closed one only in its own session', () => {
    expect(card([record('invalidated')]).bull?.state).toBe('Waiting for retest');
    const nothing = [{ ...snap('AAA'), evidence: { bull: quiet, bear: quiet } }];
    expect(card([record('invalidated')], nothing).bull?.state).toBe('Invalidated');
    expect(card([record('invalidated', { candleAt: new Date(at('09:45', '2026-12-21')) })], nothing).bull).toBeNull();
  });
  it('ignores a state it does not know', () => {
    expect(card([record('buy_now')]).bull?.state).toBe('Waiting for retest');
  });
});

describe('StageService', () => {
  const f = feed([quote('AAA')]);
  const market = { compute: async () => ({ intel: computeMarketIntel(f, new Date(NOW), '2026-12-22'), feed: f }), intel: async () => ({ status: 'disabled' }) };

  it('stores the session once per symbol and survives a database without the table', async () => {
    const upsert = vi.fn().mockResolvedValue({});
    const svc = new StageService({ stageSession: { upsert } } as never, market as never, sectors as never);
    await svc.store('AAA', [k(at('09:15'), 100, 101)], NOW);
    await svc.store('AAA', [], NOW);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0][0]).toMatchObject({ where: { symbol: 'AAA' }, update: { session: '2026-12-22', bars: [[0, 100, 102, 99, 101, 100]] } });
    upsert.mockRejectedValue(new Error('no table'));
    await expect(svc.store('AAA', [k(at('09:15'), 100, 101)], NOW)).resolves.toBeUndefined();
    const down = { findMany: vi.fn().mockRejectedValue(new Error('no table')) };
    const out = await new StageService({ stageSession: down, structureSnapshot: down, intelligenceRun: down, $queryRaw: down.findMany } as never, market as never, sectors as never).stage(new Date(NOW));
    expect(out.status === 'ok' && out.stocks[0].history.status).toBe('unavailable');
  });

  it('reads the store once for screens that ask together', async () => {
    const rows = { findMany: vi.fn().mockResolvedValue([row('AAA')]) };
    const svc = new StageService({ stageSession: rows, structureSnapshot: { findMany: async () => [] }, intelligenceRun: { findMany: async () => [{ status: 'credential' }] }, $queryRaw: async () => [] } as never, market as never, sectors as never);
    await Promise.all([svc.stage(new Date(NOW)), svc.stage(new Date(NOW)), svc.stage(new Date(NOW))]);
    expect(rows.findMany).toHaveBeenCalledTimes(1);
    vi.stubEnv('WORKSTATION_STRUCTURE_SCAN', 'on');
    const out = await svc.stage(new Date(NOW));
    expect(out.status === 'ok' && out.stocks.map((x) => [x.symbol, x.sector])[0]).toEqual(['AAA', 'Healthcare']);
    expect(out.status === 'ok' && out.scan.paused).toBe(true);
  });

  it('serves no candles while market display is not permitted', async () => {
    vi.stubEnv('WORKSTATION_MARKET_DISPLAY', 'off');
    const rows = { findMany: vi.fn() };
    expect((await new StageService({ stageSession: rows } as never, market as never, sectors as never).candles(['AAA'])).status).toBe('disabled');
    expect(rows.findMany).not.toHaveBeenCalled();
  });
});
