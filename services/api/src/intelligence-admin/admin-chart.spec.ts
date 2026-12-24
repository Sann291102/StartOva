import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CANDLE_MS, sessionVwap, type Candle } from '../workstation/structure-engine';
import { MAX_PER_LAYER, adminOverlays, chartTrades, type TradeRow } from './admin-chart';

// Unit fixtures: hand-built candles for the pure engine. Not market data.
const T0 = Date.parse('2026-12-18T03:45:00Z'); // 09:15 IST

function series(rows: Array<[number, number, number, number]>, start = T0): Candle[] {
  return rows.map(([o, h, l, c], i) => ({ t: start + i * CANDLE_MS, o, h, l, c, v: 1000 }));
}

function quiet(n: number, p: number): Array<[number, number, number, number]> {
  return Array.from({ length: n }, (_, i) => (i % 2 ? [p + 0.2, p + 0.6, p - 0.4, p - 0.1] : [p - 0.1, p + 0.5, p - 0.5, p + 0.2]));
}

/** A quiet base, a swing high, a demand zone left upward, then a return into it. */
function tape(): Candle[] {
  const t = quiet(16, 100);
  t[8] = [100, 101.2, 99.8, 100.1];
  return series([
    ...t,
    [100, 102, 99.9, 101.9],
    [101.9, 104, 101.8, 103.9],
    [103.9, 106, 103.8, 105.9],
    [105.9, 106.5, 105, 105.2],
    [105.2, 105.6, 104, 104.4],
    [104.4, 104.5, 100.3, 100.8],
  ]);
}

describe('admin chart overlays (M5 phase 2)', () => {
  it('names why there is no chart instead of drawing one', () => {
    expect(adminOverlays([], T0)).toEqual({ ok: false, reason: 'no_closed_candles' });
    expect(adminOverlays(series(quiet(6, 100)), T0 + 20 * CANDLE_MS)).toEqual({ ok: false, reason: 'too_few_candles' });
  });

  it('draws closed candles only, with zone, break and VWAP prices', () => {
    const c = tape();
    const forming: Candle = { t: c[c.length - 1].t + CANDLE_MS, o: 100, h: 100, l: 90, c: 90, v: 10 };
    const out = adminOverlays([...c, forming], forming.t + 60_000);
    if (!out.ok) throw new Error('expected overlays');
    const o = out.overlays;
    expect(o.candles).toHaveLength(c.length);
    expect(o.lastClosedAt).toBe(c[c.length - 1].t);

    const demand = o.zones.find((z) => z.kind === 'demand');
    expect(demand).toBeDefined();
    expect(demand!.top).toBeGreaterThan(demand!.bottom);
    expect(demand!.touchedAt).toEqual([c[c.length - 1].t]);

    const bull = o.breaks.find((b) => b.side === 'bull');
    expect(bull).toEqual({ side: 'bull', at: expect.any(Number), from: c[8].t, level: 101.2 });
    expect(bull!.from).toBeLessThan(bull!.at);

    expect(o.vwap).toHaveLength(c.length);
    expect(o.vwap[o.vwap.length - 1].v).toBeCloseTo(sessionVwap(c)!, 2);
  });

  it('gives a filled gap the candle that filled it, and an open gap none', () => {
    const rows: Array<[number, number, number, number]> = [
      ...quiet(16, 100),
      [100, 101, 99.8, 100.9], // first: high 101
      [100.9, 104, 100.8, 103.8], // middle
      [103.8, 105, 102, 104.8], // third: low 102, so a bullish gap 101 to 102
      [104.8, 105.2, 104, 104.5],
      [104.5, 104.6, 100.5, 100.7], // trades back through 101: filled here
    ];
    const c = series(rows);
    const out = adminOverlays(c, c[c.length - 1].t + CANDLE_MS);
    if (!out.ok) throw new Error('expected overlays');
    const gap = out.overlays.gaps.find((g) => g.bullish && g.bottom === 101 && g.top === 102);
    expect(gap).toEqual({ bullish: true, top: 102, bottom: 101, at: c[17].t, filledAt: c[20].t });

    const open = adminOverlays(c.slice(0, 20), c[19].t + CANDLE_MS);
    if (!open.ok) throw new Error('expected overlays');
    expect(open.overlays.gaps.find((g) => g.bottom === 101 && g.top === 102)?.filledAt).toBeNull();
  });

  it('keeps every layer bounded', () => {
    expect(MAX_PER_LAYER).toBeLessThanOrEqual(200);
  });
});

describe('admin chart paper trades', () => {
  const decided = new Date('2026-12-18T05:00:00Z');
  const base: TradeRow = {
    id: 'i1', profileId: 'p1', side: 'BUY', status: 'FILLED', decidedAt: decided, stopPrice: '99.50', targetPrice: '103.00',
    position: null, outcome: null,
  };

  it('shows an open paper position with its levels', () => {
    const [t] = chartTrades([{ ...base, position: { entryPrice: '100.25', entryAt: decided, stopPrice: '99.50', targetPrice: '103.00', state: 'OPEN', exitReason: null } }], () => 'Zone agent');
    expect(t).toMatchObject({ intentId: 'i1', profile: 'Zone agent', side: 'long', open: true, entryPrice: 100.25, stopPrice: 99.5, targetPrice: 103, exitAt: null, result: null });
  });

  it('shows a closed paper trade with its exit and result', () => {
    const exitAt = new Date('2026-12-18T06:00:00Z');
    const [t] = chartTrades(
      [{ ...base, side: 'SELL', status: 'CLOSED', outcome: { entryPrice: '100.25', exitPrice: '99.10', entryAt: decided, exitAt, result: 'WIN', realizedPnl: '115.00', exitReason: 'target' } }],
      () => 'Zone agent',
    );
    expect(t).toMatchObject({ side: 'short', open: false, exitPrice: 99.1, exitAt: exitAt.toISOString(), result: 'WIN', realizedPnl: 115, exitReason: 'target' });
  });

  it('keeps a missing price missing, never zero', () => {
    const [t] = chartTrades([{ ...base, stopPrice: null, targetPrice: null }], (id) => id);
    expect(t).toMatchObject({ entryPrice: null, stopPrice: null, targetPrice: null, entryAt: null, open: false });
  });

  it('lists trades oldest first', () => {
    const later = { ...base, id: 'i2', decidedAt: new Date(decided.getTime() + 60_000) };
    expect(chartTrades([later, base], (id) => id).map((t) => t.intentId)).toEqual(['i1', 'i2']);
  });
});

describe('admin chart boundaries', () => {
  const DIR = __dirname;
  const sources = readdirSync(DIR)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
    .map((f) => ({ file: f, text: readFileSync(join(DIR, f), 'utf8') }));
  const imports = (text: string) => [...text.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);

  it('is admin-only and read-only', () => {
    const controller = sources.find((s) => s.file === 'admin-chart.controller.ts')!.text;
    expect(controller).toMatch(/@UseGuards\(AdminAccessGuard\)\s*@Right\('agents'\)\s*@Controller\('admin\/intelligence-chart'\)/);
    for (const s of sources) expect(s.text, s.file).not.toMatch(/@(Post|Put|Patch|Delete)\(/);
    // Reads only: no Prisma write anywhere in the folder.
    for (const s of sources) expect(s.text, s.file).not.toMatch(/\.(create|createMany|update|updateMany|upsert|delete|deleteMany|\$executeRaw\w*)\(/);
  });

  it('never reaches a broker, the order simulator or order placement; reads paper execution only for the agent name', () => {
    const offenders = sources.flatMap((s) =>
      imports(s.text)
        .filter((m) => /(^|\/)(broker|sim|trader-ceo|autonomous|paper-execution)(\/|$)/.test(m) && m !== '../paper-execution/zone-execution')
        .map((m) => `${s.file} -> ${m}`),
    );
    expect(offenders).toEqual([]);
    for (const s of sources) expect(s.text, s.file).not.toMatch(/fetch\(/);
  });

  it('the customer projection never reads this folder', () => {
    const ws = join(DIR, '..', 'workstation');
    const offenders = readdirSync(ws)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
      .filter((f) => /intelligence-admin/.test(readFileSync(join(ws, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
