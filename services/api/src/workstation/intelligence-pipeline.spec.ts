import { describe, expect, it } from 'vitest';
import {
  aggregate,
  ema,
  higherTimeframes,
  relativeVolume,
  sectorAgreement,
  sectorBreadth,
  timeframeAgreement,
  volumeParticipation,
} from './context-signals';
import { recordChecks } from './evidence-record';
import { readContext } from './evidence-record.service';
import { computeMarketIntel, BOARD_SIZE } from './market-intel';
import { boardRanks } from './evidence-record.service';
import { CHECK_AGENT, PIPELINE_AGENTS, PIPELINE_STAGES, PipelineTally, votesFromChecks } from './pipeline-run';
import { sectorUniverse } from './market-intel';
import { cashUniverse, dueSymbols, parseSectorInfo, SECTOR_REFRESH_MS } from './sector-map.service';
import { CANDLE_MS, type Candle, type SideEvidence } from './structure-engine';
import { lastIstDays } from './structure-scan.service';
import { PRICE_SHAPED, rowContext } from './structure-view';
import { ABANDONED_AFTER_MS, toPipelineRun } from './workstation.service';

const IST = 330 * 60_000;
/** Epoch ms of `hh:mm` IST on yyyy-mm-dd. */
const at = (day: string, hh: number, mm: number) => Date.parse(`${day}T00:00:00Z`) - IST + (hh * 60 + mm) * 60_000;

/** One session of closed 5-minute candles from 09:15 to `toMin` minutes past 09:15, each with `vol` volume. */
function session(day: string, bars: number, vol: number, drift = 0): Candle[] {
  return Array.from({ length: bars }, (_, i) => {
    const t = at(day, 9, 15) + i * CANDLE_MS;
    const c = 100 + i * drift;
    return { t, o: c, h: c + 1, l: c - 1, c, v: vol };
  });
}

describe('relative volume', () => {
  it("compares today's volume to the prior sessions' average to the same time", () => {
    const candles = [...session('2026-12-16', 75, 100), ...session('2026-12-17', 75, 300), ...session('2026-12-18', 12, 400)];
    const rv = relativeVolume(candles)!;
    // today: 12 bars × 400 = 4800; prior to the same minute: 1200 and 3600 → mean 2400
    expect(rv).toEqual({ ratio: 2, sessions: 2, asOf: candles[candles.length - 1].t });
  });

  it('is not read with fewer than two prior sessions, or no volume', () => {
    expect(relativeVolume([...session('2026-12-17', 75, 300), ...session('2026-12-18', 12, 400)])).toBeNull();
    expect(relativeVolume([...session('2026-12-16', 75, 0), ...session('2026-12-17', 75, 0), ...session('2026-12-18', 12, 0)])).toBeNull();
    expect(relativeVolume([])).toBeNull();
  });

  it('votes on participation, and its words carry no price-shaped number', () => {
    const v = volumeParticipation({ ratio: 1.37, sessions: 4, asOf: 0 });
    expect(v.result).toBe('pass');
    expect(PRICE_SHAPED.test(v.detail)).toBe(false);
    expect(volumeParticipation({ ratio: 0.62, sessions: 4, asOf: 0 }).result).toBe('fail');
    expect(volumeParticipation(null).result).toBe('not_assessed');
  });
});

describe('higher timeframes', () => {
  it('folds 5-minute candles into complete 15-minute and 1-hour bars only', () => {
    const day = session('2026-12-18', 13, 10); // 09:15 .. 10:15 open: four full 15 m bars + one 5 m candle
    const m15 = aggregate(day, 15);
    expect(m15).toHaveLength(4);
    expect(m15[0]).toMatchObject({ t: at('2026-12-18', 9, 15), v: 30 });
    expect(aggregate(day, 60)).toHaveLength(1);
  });

  it('reads the trend against a 20-bar average, and abstains without enough bars', () => {
    expect(ema([1, 2, 3], 20)).toBeNull();
    // Six complete hourly bars a session, so four sessions are needed for a 20-bar 1-hour average.
    const up = ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'].flatMap((d) => session(d, 75, 10, 0.2));
    // A rising session restarts at 100 each day, so take one long climb instead.
    const climb = up.map((c, i) => ({ ...c, o: 100 + i * 0.1, h: 101 + i * 0.1, l: 99 + i * 0.1, c: 100 + i * 0.1 }));
    const tfs = higherTimeframes(climb);
    expect(tfs.m15.trend).toBe('up');
    expect(tfs.h1.trend).toBe('up');
    expect(timeframeAgreement('bull', tfs).result).toBe('pass');
    expect(timeframeAgreement('bear', tfs).result).toBe('fail');
    expect(timeframeAgreement('bull', higherTimeframes(session('2026-12-18', 12, 10))).result).toBe('not_assessed');
  });
});

describe('sector breadth', () => {
  const sectorOf = new Map([
    ['HDFCBANK', 'Financials'],
    ['ICICIBANK', 'Financials'],
    ['SBIN', 'Financials'],
    ['TCS', 'Information Technology'],
  ]);
  const reads = sectorBreadth(sectorOf, [
    { symbol: 'HDFCBANK', changePct: 1.2 },
    { symbol: 'ICICIBANK', changePct: 0.4 },
    { symbol: 'SBIN', changePct: -0.3 },
    { symbol: 'TCS', changePct: -1 },
    { symbol: 'UNMAPPED', changePct: 3 },
  ]);

  it("reads each sector from its own stocks' changes", () => {
    expect(reads.get('Financials')).toEqual({ sector: 'Financials', members: 3, advancing: 2, declining: 1, medianChangePct: 0.4 });
    expect(reads.has('UNMAPPED')).toBe(false);
  });

  it('agrees with the side most of the sector moves, and abstains on a thin sector', () => {
    expect(sectorAgreement('bull', reads.get('Financials')).result).toBe('pass');
    expect(sectorAgreement('bear', reads.get('Financials')).result).toBe('fail');
    expect(sectorAgreement('bear', reads.get('Information Technology')).result).toBe('not_assessed');
    expect(sectorAgreement('bull', undefined).result).toBe('not_assessed');
  });
});

describe('sector map source', () => {
  it('takes sector and industry from Dhan company info, and nothing from a malformed body', () => {
    const body = { info: { sections: { CO: { SECTOR: ' Energy ', INDUSTRY: 'Petroleum Products', EPS: '59.69' } } } };
    expect(parseSectorInfo(body)).toEqual({ sector: 'Energy', industry: 'Petroleum Products', marketCapCr: null });
    expect(parseSectorInfo({ info: null, error: 'not in the scrip master' })).toBeNull();
    expect(parseSectorInfo({ info: { sections: { CO: { SECTOR: 42 } } } })).toBeNull();
    expect(parseSectorInfo({ info: { sections: { CO: { SECTOR: 'x'.repeat(81) } } } })).toBeNull();
  });

  it('reads the market value in crore, and never a zero or a text', () => {
    const cap = (MARKET_CAP: unknown) => parseSectorInfo({ info: { sections: { CO: { SECTOR: 'Energy', MARKET_CAP } } } })?.marketCapCr;
    expect([cap('1671268.532167'), cap('0'), cap(''), cap('n/a'), cap('-5'), cap(undefined)]).toEqual([1671268.532167, null, null, null, null, null]);
  });

  it('covers every stock of the feed once, priced or not, under its current name', () => {
    const q = (symbol: string, instrumentId: string, ltp: number | null = 1) => ({ symbol, instrumentId, ltp }) as never;
    const feed = (stocks: unknown) => ({ stocks }) as never;
    // Both orders: the older name never hides the current one, and stands where it is alone.
    expect(sectorUniverse(feed([q('ETERNAL', '5097', null), q('TCS', '1'), q('ZOMATO', '5097'), q('TATAMOTORS', '759')]))).toEqual(['ETERNAL', 'TATAMOTORS', 'TCS']);
    expect(sectorUniverse(feed([q('ZOMATO', '5097'), q('ETERNAL', '5097')]))).toEqual(['ETERNAL']);
    expect(sectorUniverse(feed(undefined))).toEqual([]);
  });

  it('takes the shares outside F&O, the most traded first, and nothing from an odd body', () => {
    const body = { fields: ['id', 'symbol', 'ltp', 'volume'], rows: [['1', 'QUIET', 10, 1], ['2', 'BUSY', 10, 900], ['3', 'NOPRICE', null, null], ['4', '', 1, 1], 'x'] };
    expect(cashUniverse(body)).toEqual(['BUSY', 'QUIET', 'NOPRICE']);
    for (const odd of [null, {}, { fields: ['id'], rows: [['1']] }, { rows: [] }]) expect(cashUniverse(odd)).toEqual([]);
  });

  it('looks up unmapped stocks first, then ones past the weekly refresh', () => {
    const now = Date.parse('2026-12-21T04:00:00Z');
    const stored = new Map([
      ['A', new Date(now - SECTOR_REFRESH_MS - 1)],
      ['B', new Date(now - 1000)],
    ]);
    expect(dueSymbols(['A', 'B', 'C'], stored, now)).toEqual(['C', 'A']);
    expect(dueSymbols(['A', 'B', 'C'], stored, now, 1)).toEqual(['C']);
  });
});

describe('evidence checks as agent votes', () => {
  const side: SideEvidence = {
    vwap: true,
    ob: 'fresh',
    bos: true,
    fvg: 'open',
    sweep: false,
    retest: 0,
    state: { key: 'fresh-untested', label: 'Fresh zone, untested' },
    zoneFormedAt: 0,
    working: [],
  };
  const none: SideEvidence = { ...side, ob: 'none', bos: false, fvg: 'none', state: { key: 'no-zone', label: 'No zone' } };

  it('records the context votes when the scan supplied them, and abstains when not', () => {
    const withCtx = recordChecks({
      side: 'bull',
      evidence: side,
      opposing: none,
      boardRank: 3,
      boardSize: BOARD_SIZE,
      context: {
        sector: { result: 'pass', detail: 'Financials: 5 of 8 F&O stocks up, 3 down today' },
        timeframes: { result: 'fail', detail: '15-minute close below its 20-bar average; 1-hour close above its 20-bar average' },
        volume: { result: 'pass', detail: 'Volume so far today is 1.4× the average of the prior 4 sessions to the same time' },
      },
    });
    expect(withCtx.map((c) => c.key)).toEqual([
      'board_rank',
      'vwap_side',
      'latest_bos',
      'zone_unbroken',
      'impulse_gap',
      'recent_sweep',
      'zone_fresh',
      'sector_agrees',
      'timeframes_agree',
      'volume_participation',
    ]);
    expect(withCtx.find((c) => c.key === 'sector_agrees')?.result).toBe('pass');
    expect(withCtx.find((c) => c.key === 'timeframes_agree')?.result).toBe('fail');
    const bare = recordChecks({ side: 'bull', evidence: side, opposing: none, boardRank: 3, boardSize: BOARD_SIZE });
    expect(bare.filter((c) => c.result === 'not_assessed').map((c) => c.key)).toEqual(['sector_agrees', 'timeframes_agree', 'volume_participation']);

    const c = votesFromChecks(withCtx);
    expect(c.votes).toHaveLength(10);
    expect(c.votes.find((v) => v.check === 'sector_agrees')).toMatchObject({ agent: 'sector-strength', vote: 'agree' });
    expect(c.votes.find((v) => v.check === 'timeframes_agree')).toMatchObject({ agent: 'timeframe-confirm', vote: 'disagree' });
    expect(c.votes.find((v) => v.check === 'recent_sweep')).toMatchObject({ agent: 'liquidity-sweep', vote: 'disagree' });
    expect(c.agree + c.disagree + c.abstain).toBe(10);
    expect(c.agreementPct).toBe(Math.round((c.agree / (c.agree + c.disagree)) * 100));
    for (const v of c.votes) expect(PRICE_SHAPED.test(v.detail)).toBe(false);
  });

  it('every check has a voting agent, and every voting agent is a pipeline agent', () => {
    for (const agent of Object.values(CHECK_AGENT)) expect(PIPELINE_AGENTS).toContain(agent);
    expect(votesFromChecks([]).agreementPct).toBeNull();
  });

  it('reads stored context votes defensively', () => {
    const ctx = readContext({ bull: { sector: { result: 'pass', detail: 'x' }, timeframes: { result: 'nonsense', detail: 'y' } } }, 'bull');
    expect(ctx).toEqual({ sector: { result: 'pass', detail: 'x' }, timeframes: undefined, volume: undefined });
    expect(readContext(null, 'bull')).toBeUndefined();
    expect(readContext({ bear: {} }, 'bull')).toBeUndefined();
  });
});

describe('pipeline tally', () => {
  it('counts each stage from what the pass really produced', () => {
    const t = new PipelineTally(Date.parse('2026-12-21T04:00:00Z'));
    t.symbols = 4;
    t.start('market_scan', 1);
    t.finish('market_scan', 2);
    t.start('market_structure', 3);
    expect(t.current()).toBe('market_structure');
    t.add({ read: true, stock: false, zoneOrGap: true, sweep: true, timeframesAgree: true }); // an index: read, not counted later
    t.add({ read: true, stock: true, zoneOrGap: true, sweep: true, timeframesAgree: true });
    t.add({ read: true, stock: true, zoneOrGap: true, sweep: false, timeframesAgree: false });
    t.add({ read: false, stock: true, zoneOrGap: true, sweep: true, timeframesAgree: true }); // unreadable: nothing
    t.addSetup('waiting_retest', true);
    t.addSetup('retest_in_progress', true);
    t.addSetup('retest_in_progress', false);
    const s = Object.fromEntries(t.stages().map((x) => [x.key, x]));
    expect(s.market_scan).toMatchObject({ count: 4, of: null });
    expect(s.market_structure).toMatchObject({ count: 3, of: 4, finishedAt: null });
    expect([s.zone_detect.count, s.liquidity.count, s.timeframes.count]).toEqual([2, 1, 1]);
    expect([s.setup.count, s.risk.count, s.decision.count]).toEqual([3, 2, 1]);
    expect(t.outcome(5)).toEqual({ setups: 3, waiting: 1, retesting: 2, ready: 1, invalidatedToday: 5 });
    expect(PIPELINE_STAGES.map((x) => x.n)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08']);
  });

  it('reports a pass that lost its process as abandoned, not running', () => {
    const started = new Date('2026-12-21T04:00:00Z');
    const row = { runId: 'r', trigger: 'candle', status: 'running', marketOpen: true, candleAt: null, stage: 'setup', stages: [{ n: '01', key: 'market_scan', count: 9, of: null, startedAt: started.toISOString(), finishedAt: null, junk: 1 }, { key: 'bogus' }], outcome: null, startedAt: started, finishedAt: null };
    const live = toPipelineRun(row, started.getTime() + 30_000);
    expect(live).toMatchObject({ status: 'running', stage: 'setup' });
    expect(live.stages).toEqual([{ n: '01', key: 'market_scan', count: 9, of: null, startedAt: started.toISOString(), finishedAt: null }]);
    expect(toPipelineRun(row, started.getTime() + ABANDONED_AFTER_MS + 1)).toMatchObject({ status: 'abandoned', stage: null });
  });
});

describe('boards with every candidate', () => {
  const quote = (symbol: string, changePct: number, i: number) => ({
    instrumentId: `id${i}`,
    symbol,
    displayName: symbol,
    ltp: 100 + changePct,
    previousClose: 100,
    open: 100,
    high: 100 + Math.max(changePct, 0) + 0.5,
    low: 100 + Math.min(changePct, 0) - 0.5,
    volume: 1000,
    session: '2026-12-21',
    updatedAt: '2026-12-21T04:00:00.000Z',
  });
  const feed = {
    marketOpen: true,
    indices: [{ ...quote('NIFTY', 0.1, 999), instrumentId: '13' }],
    stocks: Array.from({ length: 40 }, (_, i) => quote(`S${String(i).padStart(2, '0')}`, i + 1, i)),
  };
  const now = new Date('2026-12-21T04:00:30.000Z');

  it('lists every candidate on request with the same ranks, and keeps the rank check on the top 25', () => {
    const top = computeMarketIntel(feed as never, now, '2026-12-21');
    const all = computeMarketIntel(feed as never, now, '2026-12-21', { allRows: true });
    if (top.status !== 'ok' || all.status !== 'ok') throw new Error('expected ok');
    expect(top.boards.bull.rows).toHaveLength(BOARD_SIZE);
    expect(top.boards.bull.limit).toBe(BOARD_SIZE);
    expect(all.boards.bull.rows).toHaveLength(40);
    expect(all.boards.bull.limit).toBeNull();
    expect(all.boards.bull.rows.slice(0, BOARD_SIZE).map((r) => [r.symbol, r.rank])).toEqual(top.boards.bull.rows.map((r) => [r.symbol, r.rank]));
    const ranks = boardRanks(all)!;
    expect(ranks.size).toBe(BOARD_SIZE);
    expect([...ranks.values()].every((r) => (r.bull ?? 0) <= BOARD_SIZE)).toBe(true);
  });
});

describe('row context', () => {
  it('passes through what the scan read and nothing malformed', () => {
    expect(rowContext({ sector: 'Energy', rvol: { ratio: 1.42, sessions: 4 }, tf: { m15: 'up', h1: 'down' } })).toEqual({
      sector: 'Energy',
      rvol: 1.42,
      rvolSessions: 4,
      tf15: 'up',
      tf1h: 'down',
    });
    expect(rowContext(undefined)).toEqual({ sector: null, rvol: null, rvolSessions: null, tf15: null, tf1h: null });
    expect(rowContext({ rvol: { ratio: 'x' }, tf: { m15: 'sideways' } })).toMatchObject({ rvol: null, tf15: null });
  });
});

describe('gating checks', () => {
  it('match the zone paper agent’s gating list exactly', async () => {
    const { BOOK_CHECKS } = await import('../paper-execution/zone-book');
    const { GATING_CHECK_KEYS } = await import('./evidence-record');
    expect([...GATING_CHECK_KEYS].sort()).toEqual(BOOK_CHECKS.filter((c) => c.gating).map((c) => c.key).sort());
  });
});

describe('candle window', () => {
  it('gives the structure engine the last five IST days of a wider fetch', () => {
    // Mon 21 Dec 2026 10:30 IST.
    const now = Date.UTC(2026, 11, 21, 5, 0);
    const day = (d: number, h: number) => ({ t: Date.UTC(2026, 11, d, h, 0), o: 1, h: 1, l: 1, c: 1, v: 1 });
    const candles = [day(14, 4), day(16, 18), day(17, 4), day(18, 4), day(21, 4)];
    // 17 Dec 00:00 IST is 16 Dec 18:30 UTC: the 16 Dec 18:00 UTC candle falls outside.
    expect(lastIstDays(candles, now, 5).map((c) => new Date(c.t).getUTCDate())).toEqual([17, 18, 21]);
    expect(lastIstDays(candles, now, 8)).toHaveLength(5);
  });
});
