import { describe, expect, it } from 'vitest';
import {
  CANDLE_MS,
  STRUCTURE_RULES_VERSION,
  analyseStructure,
  atr,
  breaks,
  closedCandles,
  fairValueGaps,
  latestBreak,
  sessionKey,
  sessionVwap,
  swingPivots,
  sweeps,
  vwapSeries,
  zones,
  type Candle,
} from './structure-engine';

// Unit fixtures: hand-built candles for the pure engine. Not market data.
const T0 = Date.parse('2026-12-18T03:45:00Z'); // 09:15 IST

/** Build candles from [o, h, l, c] tuples, 5 minutes apart, volume 1000. */
function series(rows: Array<[number, number, number, number]>, start = T0): Candle[] {
  return rows.map(([o, h, l, c], i) => ({ t: start + i * CANDLE_MS, o, h, l, c, v: 1000 }));
}

/** A quiet tape: small alternating bars around `p`. */
function quiet(n: number, p: number): Array<[number, number, number, number]> {
  return Array.from({ length: n }, (_, i) => (i % 2 ? [p + 0.2, p + 0.6, p - 0.4, p - 0.1] : [p - 0.1, p + 0.5, p - 0.5, p + 0.2]));
}

describe('structure engine: inputs', () => {
  it('names the IST day on both sides of IST midnight, whatever was asked before', () => {
    const lastMs = Date.parse('2026-12-18T18:29:59.999Z');
    expect([lastMs, lastMs + 1, lastMs].map(sessionKey)).toEqual(['2026-12-18', '2026-12-19', '2026-12-18']);
    expect(() => sessionKey(Number.NaN)).toThrow(RangeError);
  });

  it('drops the forming candle, duplicates and impossible bars', () => {
    const c = series([
      [10, 11, 9, 10.5],
      [10.5, 11, 10, 10.8],
      [10.8, 12, 10.5, 11.5],
    ]);
    const bad = { t: T0 + 10 * CANDLE_MS, o: 1, h: 0.5, l: 1, c: 1, v: 1 };
    const now = T0 + 2 * CANDLE_MS + 60_000; // third candle still forming
    const out = closedCandles([...c, c[0], bad], now);
    expect(out.map((x) => x.t)).toEqual([T0, T0 + CANDLE_MS]);
  });

  it('needs period + 1 candles for ATR, and reports no pivots on a flat tape', () => {
    expect(atr(series(quiet(10, 100)))).toBeNull();
    expect(atr(series(quiet(20, 100)))).toBeGreaterThan(0);
    const flat = series(Array.from({ length: 12 }, () => [5, 5, 5, 5] as [number, number, number, number]));
    expect(swingPivots(flat)).toEqual({ highs: [], lows: [] });
  });

  it('gives no VWAP when the session reports no volume', () => {
    const c = series(quiet(5, 100)).map((x) => ({ ...x, v: 0 }));
    expect(sessionVwap(c)).toBeNull();
    expect(sessionVwap(series(quiet(5, 100)))).toBeCloseTo(100, 0);
  });
});

describe('structure engine: detectors', () => {
  it('finds a bullish gap and notices when it is filled', () => {
    const c = series([
      [100, 101, 99, 100.5],
      [100.5, 105, 100.4, 104.8],
      [104.8, 106, 102, 105.5],
      [105.5, 106, 104, 105],
    ]);
    const open = fairValueGaps(c).filter((g) => g.bullish);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ bottom: 101, top: 102, filled: false });
    const filled = fairValueGaps([...c, { ...c[3], t: c[3].t + CANDLE_MS, l: 100.9 }]).find((g) => g.bullish)!;
    expect(filled.filled).toBe(true);
  });

  it('marks a demand zone from a quiet base and a hard move up, then counts returns and breaks', () => {
    const base = quiet(16, 100);
    const move: Array<[number, number, number, number]> = [
      [100, 102, 99.9, 101.9],
      [101.9, 104, 101.8, 103.9],
      [103.9, 106, 103.8, 105.9],
      [105.9, 106.5, 105, 105.2], // first close against the move ends it
      [105.2, 105.6, 104, 104.4],
    ];
    const z0 = zones(series([...base, ...move]), atr(series([...base, ...move])));
    const demand = z0.find((z) => z.kind === 'demand')!;
    expect(demand).toBeDefined();
    expect(demand.status).toBe('fresh');

    const back: Array<[number, number, number, number]> = [[104.4, 104.5, 100.3, 100.8]];
    const withReturn = series([...base, ...move, ...back]);
    const touched = zones(withReturn, atr(withReturn)).find((z) => z.formedAt === demand.formedAt)!;
    expect(touched.touches).toBe(1);
    expect(touched.status).toBe('touched');

    const broken = series([...base, ...move, ...back, [100.8, 101, 97, 97.5]]);
    const z2 = zones(broken, atr(broken)).find((z) => z.formedAt === demand.formedAt)!;
    expect(z2.status).toBe('broken');
    expect(z2.brokenAt).not.toBeNull();
  });

  it('calls it a sweep only when price closes back above the pool', () => {
    const rows: Array<[number, number, number, number]> = [
      ...quiet(4, 102),
      [102, 102.4, 100, 101.8], // swing low at 100
      ...quiet(4, 102),
      [102, 102.3, 100.05, 101.9], // second low at ~100: a pool
      ...quiet(4, 102),
    ];
    const swept = series([...rows, [101.9, 102, 98.5, 100.9]]);
    const s = sweeps(swept, atr(swept));
    expect(s.some((x) => x.bullish)).toBe(true);
    const broke = series([...rows, [101.9, 102, 98.5, 99]]);
    expect(sweeps(broke, atr(broke)).some((x) => x.bullish)).toBe(false);
  });
});

describe('analyseStructure', () => {
  it('refuses short histories rather than guessing', () => {
    const c = series(quiet(6, 100));
    expect(analyseStructure(c, T0 + 20 * CANDLE_MS)).toEqual({ ok: false, reason: 'too_few_candles' });
    expect(analyseStructure([], T0)).toEqual({ ok: false, reason: 'no_closed_candles' });
  });

  it('describes evidence per side with the rule version, and ignores the forming candle', () => {
    // A clear swing high at 101.2 inside the quiet tape, so the move up breaks structure.
    const tape = quiet(16, 100);
    tape[8] = [100, 101.2, 99.8, 100.1];
    const rows: Array<[number, number, number, number]> = [
      ...tape,
      [100, 102, 99.9, 101.9],
      [101.9, 104, 101.8, 103.9],
      [103.9, 106, 103.8, 105.9],
      [105.9, 106.5, 105, 105.2],
      [105.2, 105.6, 104, 104.4],
    ];
    const closed = series(rows);
    // A forming candle that would break the zone must not count.
    const forming: Candle = { t: closed[closed.length - 1].t + CANDLE_MS, o: 104, h: 104, l: 95, c: 95, v: 500 };
    const now = forming.t + 60_000;
    const out = analyseStructure([...closed, forming], now);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const r = out.result;
    expect(r.rulesVersion).toBe(STRUCTURE_RULES_VERSION);
    expect(r.lastClosedAt).toBe(closed[closed.length - 1].t);
    expect(r.bull.ob).toBe('fresh');
    expect(r.bull.state.key).toBe('fresh-untested');
    expect(r.bull.state.label).toBe('Fresh zone, untested');
    expect(r.bull.vwap).toBe(true);
    expect(r.bull.bos).toBe(true);
    expect(r.bull.retest).toBe(0);
    expect(r.bear.ob).toBe('none');
    expect(r.bull.working).toHaveLength(5);
    // No output is an instruction or a level to act on.
    const text = JSON.stringify([r.bull, r.bear]).toLowerCase();
    for (const word of ['buy', 'sell', 'entry', 'stop', 'target']) expect(text).not.toContain(word);
  });

  it('reads the first return into the zone as a retest in progress', () => {
    const rows: Array<[number, number, number, number]> = [
      ...quiet(16, 100),
      [100, 102, 99.9, 101.9],
      [101.9, 104, 101.8, 103.9],
      [103.9, 106, 103.8, 105.9],
      [105.9, 106.5, 105, 105.2],
      [105.2, 105.6, 104, 104.4],
      [104.4, 104.5, 100.3, 100.8],
    ];
    const c = series(rows);
    const out = analyseStructure(c, c[c.length - 1].t + CANDLE_MS);
    if (!out.ok) throw new Error('expected a result');
    expect(out.result.bull.state).toEqual({ key: 'retest-in-progress', label: 'First retest in progress' });
    expect(out.result.bull.retest).toBe(1);
  });
});

describe('latest break of structure', () => {
  it('takes the newest break, so bullish and bearish never both hold', () => {
    const tape = quiet(10, 100);
    tape[4] = [100, 101.5, 99.8, 100.1]; // swing high 101.5
    tape[6] = [100, 100.3, 98.5, 99.9]; // swing low 98.5
    const up = series([...tape, [100, 102, 99.9, 101.8]]);
    expect(latestBreak(up)?.side).toBe('bull');
    const thenDown = series([...tape, [100, 102, 99.9, 101.8], [101.8, 101.9, 98, 98.2]]);
    expect(latestBreak(thenDown)?.side).toBe('bear');
    expect(latestBreak(series(quiet(10, 100)))).toBeNull();
  });

  it('M5 phase 2: each break names the swing it broke and that swing\'s price', () => {
    const tape = quiet(10, 100);
    tape[4] = [100, 101.5, 99.8, 100.1]; // swing high 101.5
    tape[6] = [100, 100.3, 98.5, 99.9]; // swing low 98.5
    const c = series([...tape, [100, 102, 99.9, 101.8], [101.8, 101.9, 98, 98.2]]);
    const all = breaks(c);
    expect(all.map((b) => [b.side, b.pivot, b.level])).toEqual([
      ['bull', 4, 101.5],
      ['bear', 6, 98.5],
    ]);
    for (const b of all) expect(b.pivot).toBeLessThan(b.index);
  });
});

describe('M5 phase 2: running session VWAP', () => {
  it('ends each session on the session VWAP and restarts at the next session', () => {
    const DAY = 24 * 3600_000;
    const day1 = series(quiet(6, 100), T0 - DAY);
    const day2 = series(quiet(6, 200), T0);
    const out = vwapSeries([...day1, ...day2]);
    expect(out).toHaveLength(12);
    expect(out[5].vwap).toBeCloseTo(sessionVwap(day1)!, 10);
    expect(out[11].vwap).toBeCloseTo(sessionVwap([...day1, ...day2])!, 10);
    // The second session starts from its own first candle, not from day 1.
    expect(out[6].vwap).toBeCloseTo((day2[0].h + day2[0].l + day2[0].c) / 3, 10);
  });

  it('is null until the session reports volume', () => {
    const c = series(quiet(3, 100)).map((x, i) => ({ ...x, v: i === 0 ? 0 : 1000 }));
    const out = vwapSeries(c);
    expect(out[0].vwap).toBeNull();
    expect(out[1].vwap).not.toBeNull();
  });
});

describe('milestone 5: chart events and price-free working', () => {
  const PRICE = /\d[\d,]*\.\d{2}/;
  const rows: Array<[number, number, number, number]> = (() => {
    const tape = quiet(16, 100);
    tape[8] = [100, 101.2, 99.8, 100.1];
    return [
      ...tape,
      [100, 102, 99.9, 101.9],
      [101.9, 104, 101.8, 103.9],
      [103.9, 106, 103.8, 105.9],
      [105.9, 106.5, 105, 105.2],
      [105.2, 105.6, 104, 104.4],
      [104.4, 104.5, 100.3, 100.8], // first return into the demand zone
    ];
  })();

  it('lists the zone, its return, the break and the gaps as times and kinds only', () => {
    const c = series(rows);
    const out = analyseStructure(c, c[c.length - 1].t + CANDLE_MS);
    if (!out.ok) throw new Error('expected a result');
    const ev = out.result.events;
    const demand = out.result.zones.find((z) => z.kind === 'demand')!;
    expect(demand.touchedAt).toEqual([c[c.length - 1].t]);
    expect(ev).toContainEqual({ at: demand.formedAt, kind: 'zone_formed', side: 'bull' });
    expect(ev).toContainEqual({ at: c[c.length - 1].t, kind: 'zone_retest', side: 'bull' });
    expect(ev.some((e) => e.kind === 'bos' && e.side === 'bull')).toBe(true);
    expect(ev.some((e) => e.kind === 'fvg' && e.side === 'bull')).toBe(true);
    // Oldest first, and nothing but a time, a kind and a side.
    expect([...ev].sort((a, b) => a.at - b.at).map((e) => e.at)).toEqual(ev.map((e) => e.at));
    for (const e of ev) expect(Object.keys(e).sort()).toEqual(['at', 'kind', 'side']);
  });

  it('keeps only the last two sessions', () => {
    const DAY = 24 * 3600_000;
    const old = series(rows, T0 - 2 * DAY);
    const mid = series(quiet(20, 100), T0 - DAY);
    const today = series(quiet(20, 100), T0);
    const all = [...old, ...mid, ...today];
    const out = analyseStructure(all, today[today.length - 1].t + CANDLE_MS);
    if (!out.ok) throw new Error('expected a result');
    expect(out.result.events.every((e) => e.at >= mid[0].t)).toBe(true);
  });

  it('every engine event is also counted by the break list latestBreak reads', () => {
    const c = series(rows);
    const all = breaks(c);
    expect(latestBreak(c)).toEqual(all.length ? all[all.length - 1] : null);
  });

  it('working lines carry no price: VWAP and gap edges stay on the server', () => {
    const c = series(rows);
    const out = analyseStructure(c, c[c.length - 1].t + CANDLE_MS);
    if (!out.ok) throw new Error('expected a result');
    for (const w of [...out.result.bull.working, ...out.result.bear.working]) expect(w, w).not.toMatch(PRICE);
    expect(out.result.bull.working[0]).toMatch(/^VWAP: the last close is (above|below|at) the session VWAP$/);
  });
});
