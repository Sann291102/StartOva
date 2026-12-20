/**
 * StartOva Intelligence admin chart (M5 phase 2), pure part.
 *
 * Everything the structure engine found on one symbol's closed 5-minute
 * candles, WITH prices: zone and gap boxes, the swing each break of structure
 * broke, sweep pools, the running session VWAP, and the zone agent's paper
 * trades with entry, stop and target. Owner and admins only: it is served
 * under /admin behind AdminAccessGuard. The customer chart shows event
 * markers without prices (workstation/chart-events.ts) and never reads this.
 *
 * Nothing is estimated. A missing candle feed is an unavailable chart with a
 * reason, a missing price is null.
 */
import {
  ATR_PERIOD,
  STRUCTURE_RULES_VERSION,
  atr,
  breaks,
  closedCandles,
  fairValueGaps,
  sweeps,
  vwapSeries,
  zones,
  type Candle,
} from '../workstation/structure-engine';

/** Boxes and marks kept per layer, newest first then re-sorted oldest first. */
export const MAX_PER_LAYER = 200;

export type AdminChartReason = 'candles_unreachable' | 'credential' | 'no_closed_candles' | 'too_few_candles';

export const ADMIN_CHART_REASON_TEXT: Record<AdminChartReason, string> = {
  candles_unreachable: 'The live-feed bridge did not answer for this symbol, so there are no candles to draw.',
  credential: 'The live-feed bridge reports an expired or rejected Dhan token. Run the Dhan login, then reload.',
  no_closed_candles: 'The bridge returned no closed 5-minute candles for this symbol.',
  too_few_candles: `Fewer than ${ATR_PERIOD + 1} closed candles: the structure engine needs at least that many.`,
};

export interface AdminChartOverlays {
  rulesVersion: string;
  lastClosedAt: number;
  atr: number | null;
  candles: Candle[];
  vwap: Array<{ t: number; v: number }>;
  zones: Array<{
    kind: 'demand' | 'supply';
    top: number;
    bottom: number;
    formedAt: number;
    status: 'fresh' | 'touched' | 'broken';
    brokenAt: number | null;
    touchedAt: number[];
    departureAtr: number;
  }>;
  gaps: Array<{ bullish: boolean; top: number; bottom: number; at: number; filledAt: number | null }>;
  breaks: Array<{ side: 'bull' | 'bear'; at: number; from: number; level: number }>;
  sweeps: Array<{ bullish: boolean; pool: number; at: number }>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function newest<T>(rows: T[], at: (x: T) => number): T[] {
  return rows.length <= MAX_PER_LAYER ? rows : [...rows].sort((a, b) => at(b) - at(a)).slice(0, MAX_PER_LAYER).sort((a, b) => at(a) - at(b));
}

/** The engine's full read of the candles, with prices, or why there is none. */
export function adminOverlays(raw: ReadonlyArray<Candle>, now: number): { ok: true; overlays: AdminChartOverlays } | { ok: false; reason: AdminChartReason } {
  const candles = closedCandles(raw, now);
  if (candles.length === 0) return { ok: false, reason: 'no_closed_candles' };
  if (candles.length < ATR_PERIOD + 1) return { ok: false, reason: 'too_few_candles' };
  const a = atr(candles);

  const gaps = fairValueGaps(candles).map((g) => {
    const i = candles.findIndex((c) => c.t === g.at);
    let filledAt: number | null = null;
    for (let j = i + 2; j < candles.length && g.filled; j++) {
      if (g.bullish ? candles[j].l <= g.bottom : candles[j].h >= g.top) {
        filledAt = candles[j].t;
        break;
      }
    }
    return { bullish: g.bullish, top: r2(g.top), bottom: r2(g.bottom), at: g.at, filledAt };
  });

  return {
    ok: true,
    overlays: {
      rulesVersion: STRUCTURE_RULES_VERSION,
      lastClosedAt: candles[candles.length - 1].t,
      atr: a === null ? null : r2(a),
      candles: candles.map((c) => ({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v })),
      vwap: vwapSeries(candles).flatMap((p) => (p.vwap === null ? [] : [{ t: p.t, v: r2(p.vwap) }])),
      zones: newest(
        zones(candles, a).map((z) => ({
          kind: z.kind,
          top: r2(z.top),
          bottom: r2(z.bottom),
          formedAt: z.formedAt,
          status: z.status,
          brokenAt: z.brokenAt,
          touchedAt: z.touchedAt,
          departureAtr: r2(z.departureAtr),
        })),
        (z) => z.formedAt,
      ).sort((x, y) => x.formedAt - y.formedAt),
      gaps: newest(gaps, (g) => g.at),
      breaks: newest(
        breaks(candles).map((b) => ({ side: b.side, at: candles[b.index].t, from: candles[b.pivot].t, level: r2(b.level) })),
        (b) => b.at,
      ),
      sweeps: newest(
        sweeps(candles, a).map((s) => ({ bullish: s.bullish, pool: r2(s.pool), at: s.at })),
        (s) => s.at,
      ),
    },
  };
}

/** One zone-agent paper trade on the chart. Paper only: no live broker is ever involved. */
export interface AdminChartTrade {
  intentId: string;
  profile: string;
  side: 'long' | 'short';
  status: string;
  decidedAt: string;
  entryAt: string | null;
  entryPrice: number | null;
  stopPrice: number | null;
  targetPrice: number | null;
  exitAt: string | null;
  exitPrice: number | null;
  result: string | null;
  realizedPnl: number | null;
  exitReason: string | null;
  open: boolean;
}

export interface TradeRow {
  id: string;
  profileId: string;
  side: string;
  status: string;
  decidedAt: Date;
  stopPrice: unknown;
  targetPrice: unknown;
  position: { entryPrice: unknown; entryAt: Date; stopPrice: unknown; targetPrice: unknown; state: string; exitReason: string | null } | null;
  outcome: { entryPrice: unknown; exitPrice: unknown; entryAt: Date; exitAt: Date | null; result: string; realizedPnl: unknown; exitReason: string } | null;
}

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Execution rows to chart trades, oldest first. A missing price stays null. */
export function chartTrades(rows: ReadonlyArray<TradeRow>, profileName: (id: string) => string): AdminChartTrade[] {
  return rows
    .map((r) => {
      const o = r.outcome;
      const p = r.position;
      const closed = !!o && !!o.exitAt;
      return {
        intentId: r.id,
        profile: profileName(r.profileId),
        side: (r.side === 'SELL' ? 'short' : 'long') as 'long' | 'short',
        status: r.status,
        decidedAt: r.decidedAt.toISOString(),
        entryAt: (o?.entryAt ?? p?.entryAt)?.toISOString() ?? null,
        entryPrice: num(o?.entryPrice ?? p?.entryPrice),
        stopPrice: num(p?.stopPrice ?? r.stopPrice),
        targetPrice: num(p?.targetPrice ?? r.targetPrice),
        exitAt: o?.exitAt?.toISOString() ?? null,
        exitPrice: num(o?.exitPrice),
        result: closed ? o!.result : null,
        realizedPnl: closed ? num(o!.realizedPnl) : null,
        exitReason: o?.exitReason ?? p?.exitReason ?? null,
        open: !!p && !closed && (p.state === 'OPEN' || p.state === 'EXITING'),
      };
    })
    .sort((a, b) => a.decidedAt.localeCompare(b.decidedAt));
}
