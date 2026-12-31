import type { Prisma } from '@prisma/client';
import { AGENT_SETUPS, indiaDay, isKnownRule, largerBars, type Bar, type CheckWord, type SetupSide, type SetupStep } from '@startova/strategy-core';
import { atr, breaks, fairValueGaps, sweeps } from '../workstation/structure-engine';

/**
 * The setup record: what an agent decided on, kept as it was. Pure.
 *
 * WHAT IS DRAWN. Each agent decides by its own rules, so each has its own steps:
 * the zone agent its zone and its return, the index agents the rules their setup
 * confirmed. The places are read from the candles that had CLOSED by the decision,
 * never from a later one.
 *
 * WHO SEES WHAT. The owner's admin accounts see everything. Everybody else keeps
 * the rule of the Intelligence screen (owner decision, 2026-12-25: "keep it as it
 * is"): when each step happened and what it means, but no entry, stop, target or
 * zone price of an agent. `forReader` is the only way a record leaves the server.
 */
export type RecordStep = Omit<SetupStep, 'key'> & { key: string };
export interface RecordPlan { entry: number; stop: number | null; target: number | null }
export interface SetupContract { symbol: string; optionType: 'CE' | 'PE'; strike: number; expiry: string; entry: number; stop: number; target: number }

export interface NewSetupRecord {
  tradeKey: string;
  agent: string;
  strategyId: string;
  strategyName: string;
  ruleVersion: string;
  symbol: string;
  timeframe: '5m' | '15m';
  side: SetupSide;
  decidedAt: Date;
  candleAt: Date;
  steps: RecordStep[];
  plan: RecordPlan;
  contract: SetupContract | null;
  proof: unknown;
}

export const intentKey = (id: string) => `intent:${id}`;
export const brainKey = (id: string) => `brain:${id}`;

export const recordRow = (r: NewSetupRecord): Prisma.SetupRecordCreateManyInput => ({
  ...r,
  steps: r.steps as unknown as Prisma.InputJsonValue,
  plan: r.plan as unknown as Prisma.InputJsonValue,
  contract: (r.contract ?? undefined) as Prisma.InputJsonValue | undefined,
  proof: (r.proof ?? undefined) as Prisma.InputJsonValue | undefined,
});

/** 5-minute candles that had closed at `at`. */
export const closedBy = (bars: readonly Bar[], at: number): Bar[] => bars.filter((b) => b.t + 300_000 <= at);

// ------------------------------------------------------------ the zone agent

export interface ZoneFacts {
  side: 'bull' | 'bear';
  zone: { top: number; bottom: number; formedAt: Date };
  candleAt: Date;
  checks: ReadonlyArray<{ key: string; result: string }>;
}

/** The steps of a zone trade: the stored zone, and the marks of the same structure engine on the candles closed by then. */
export function zoneSteps(f: ZoneFacts, bars: readonly Bar[]): RecordStep[] {
  const long = f.side === 'bull', until = f.candleAt.getTime(), day = indiaDay(until);
  const seen = bars.filter((b) => b.t <= until), today = (t: number) => indiaDay(t) === day;
  const check = (key: string): CheckWord => { const r = f.checks.find((c) => c.key === key)?.result; return r === 'pass' || r === 'fail' ? r : 'not_assessed'; };
  const broke = breaks(seen).filter((b) => b.side === f.side && today(seen[b.index].t)).at(-1);
  const swept = sweeps(seen, atr(seen)).filter((s) => s.bullish === long && today(s.at)).at(-1);
  const gap = fairValueGaps(seen).filter((g) => g.bullish === long && today(g.at) && g.at >= f.zone.formedAt.getTime()).at(-1);
  return [
    { key: 'bigger_picture', label: 'Bigger picture', result: check('timeframes_agree'), text: check('timeframes_agree') === 'pass' ? 'The larger charts agreed with this side.' : 'The larger charts did not clearly agree. This agent does not need them to.', at: null },
    { key: 'sweep', label: 'Sweep', result: swept ? 'pass' : 'not_assessed', text: swept ? 'Price swept an earlier turn and closed back.' : 'No sweep was seen. This agent does not need one.', at: swept?.at ?? null, ...(swept ? { price: swept.pool } : {}) },
    { key: 'structure', label: 'Break of structure', result: check('latest_bos'), text: `A candle closed ${long ? 'above the last swing high' : 'below the last swing low'}.`, at: broke ? seen[broke.pivot].t : null, ...(broke ? { to: seen[broke.index].t, price: broke.level } : {}) },
    { key: 'gap', label: 'Fair value gap', result: gap ? 'pass' : 'not_assessed', text: gap ? 'The move left a gap.' : 'No gap was seen. This step is not required.', at: gap?.at ?? null, ...(gap ? { top: gap.top, bottom: gap.bottom } : {}) },
    { key: 'order_block', label: long ? 'Demand zone' : 'Supply zone', result: 'pass', text: `Price paused here, then moved ${long ? 'up' : 'down'} fast.`, at: f.zone.formedAt.getTime(), top: f.zone.top, bottom: f.zone.bottom },
    { key: 'return', label: 'Return to the zone', result: 'pass', text: 'Price came back into the zone for the first time.', at: until },
  ];
}

// ----------------------------------------------------------- the index agents

const RULE_LABEL: Record<string, string> = {
  structure_break_confirmed: 'Break of structure', displacement_bar: 'Strong candle', order_block_mitigated: 'Order block', volume_supports_move: 'Volume',
  ema_stack_aligned: 'Averages in line', trend_momentum_confirmed: 'Momentum', price_beyond_vwap: 'VWAP', pullback_volume_lower: 'Quiet pullback',
  orb_breakout: 'Opening range', session_range_expanding: 'Range grows', liquidity_pool_swept: 'Sweep', momentum_stretched: 'Stretched RSI',
  rejection_bar: 'Rejection candle', sweep_volume_spike: 'Volume of the sweep', ema_fast_above_slow: 'Averages', price_above_vwap: 'VWAP',
};
const words = (id: string) => RULE_LABEL[id] ?? id.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/**
 * Where each rule of an index setup stands on the 15-minute candles it was decided
 * on. A rule without a place, such as an average, keeps its sentence alone.
 */
export function ruleSteps(rules: ReadonlyArray<{ id: string; note: string | null }>, bars5: readonly Bar[], side: SetupSide): { steps: RecordStep[]; candleAt: number | null } {
  const b = largerBars(bars5, 15), last = b[b.length - 1], long = side === 'long';
  if (!last) return { steps: rules.map((r) => ({ key: r.id, label: words(r.id), result: 'pass', text: r.note ?? 'Confirmed at the decision.', at: null })), candleAt: null };
  const swings = { highs: [] as number[], lows: [] as number[] };
  for (let i = 2; i + 2 < b.length; i++) {
    if ([1, 2].every((k) => b[i].h > b[i - k].h && b[i].h > b[i + k].h)) swings.highs.push(i);
    if ([1, 2].every((k) => b[i].l < b[i - k].l && b[i].l < b[i + k].l)) swings.lows.push(i);
  }
  const today = b.filter((x) => indiaDay(x.t) === indiaDay(last.t));
  const place = (id: string): Partial<RecordStep> => {
    if (id === 'structure_break_confirmed') {
      const i = (long ? swings.highs : swings.lows).at(-1);
      return i === undefined ? {} : { at: b[i].t, to: last.t, price: long ? b[i].h : b[i].l };
    }
    if (id === 'order_block_mitigated') {
      const w = b.slice(-12, -1), c = w.filter((x, i) => i > 0 && (long ? x.c < x.o : x.c > x.o)).at(-1);
      return c ? { at: c.t, top: c.h, bottom: c.l } : {};
    }
    if (id === 'orb_breakout' && today.length > 0) {
      const first = today.slice(0, 2); // the first 30 minutes
      return { at: first[0].t, to: last.t, top: Math.max(...first.map((x) => x.h)), bottom: Math.min(...first.map((x) => x.l)) };
    }
    if (id === 'liquidity_pool_swept') {
      const w = b.slice(-21, -1);
      if (w.length < 3) return {};
      const far = w.reduce((x, y) => ((long ? y.l < x.l : y.h > x.h) ? y : x));
      return { at: far.t, to: last.t, price: long ? far.l : far.h };
    }
    if (id === 'price_beyond_vwap' || id === 'price_above_vwap') {
      const v = today.reduce((s, x) => s + x.v, 0);
      return v > 0 ? { at: today[0].t, price: today.reduce((s, x) => s + ((x.h + x.l + x.c) / 3) * x.v, 0) / v } : {};
    }
    if (['displacement_bar', 'rejection_bar', 'volume_supports_move', 'sweep_volume_spike'].includes(id)) return { at: last.t };
    return {};
  };
  return { steps: rules.map((r) => ({ key: r.id, label: words(r.id), result: 'pass' as const, text: r.note ?? 'Confirmed at the decision.', at: null, ...place(r.id) })), candleAt: last.t };
}

/** The rules a setup of the catalogue needs, for an agent that stored no list of its own. */
export const rulesOf = (strategyId: string | null): string[] => AGENT_SETUPS.find((s) => s.id === strategyId)?.rules ?? [];

/** The confirmed rules an agent stored with its decision, whatever it called their fields. */
export function storedRules(json: unknown, strategyId: string | null): Array<{ id: string; note: string | null }> {
  const rows = (Array.isArray(json) ? json : []).flatMap((x) => {
    const r = (x ?? {}) as Record<string, unknown>, id = r.ruleId ?? r.id ?? r.rule;
    // Sentinel lists its own gates here (data quality, confidence). Only rules of a setup are steps of it.
    if (typeof id !== 'string' || !isKnownRule(id) || r.passed === false || r.ok === false) return [];
    const note = r.note ?? r.detail;
    return [{ id, note: typeof note === 'string' ? note : null }];
  });
  return rows.length ? rows : rulesOf(strategyId).map((id) => ({ id, note: null }));
}

// ---------------------------------------------------------------- the reader

export interface StoredSetup {
  id: string; tradeKey: string; agent: string; strategyId: string; strategyName: string; ruleVersion: string; symbol: string; timeframe: string; side: string;
  decidedAt: Date; candleAt: Date; steps: unknown; plan: unknown; contract: unknown; proof: unknown;
}
export interface SetupLive { status: 'open' | 'closed'; quantity: number; entry: number | null; entryAt: string | null; stop: number | null; exit: number | null; exitAt: string | null; exitReason: string | null; realizedPnl: number | null }

/** Numbers inside a note of an agent are its levels; a reader who may not see them gets the name of the rule alone. */
const plain = (s: RecordStep): RecordStep => {
  const { price: _p, top: _t, bottom: _b, ...rest } = s;
  return /\d/.test(rest.text) ? { ...rest, text: 'Confirmed at the decision.' } : rest;
};

export function forReader(r: StoredSetup, live: SetupLive | null, agentName: string, seesPrices: boolean) {
  const contract = (r.contract ?? null) as SetupContract | null;
  const steps = (Array.isArray(r.steps) ? r.steps : []) as RecordStep[];
  return {
    id: r.id,
    agent: agentName,
    strategy: r.strategyName,
    symbol: r.symbol,
    timeframe: r.timeframe as '5m' | '15m',
    side: r.side as SetupSide,
    decidedAt: r.decidedAt.toISOString(),
    candleAt: r.candleAt.toISOString(),
    /** False: this reader sees when things happened and no price of the agent. */
    prices: seesPrices,
    steps: seesPrices ? steps : steps.map(plain),
    plan: seesPrices ? (r.plan as RecordPlan) : null,
    contract: contract && { symbol: contract.symbol, optionType: contract.optionType, strike: contract.strike, expiry: contract.expiry, plan: seesPrices ? { entry: contract.entry, stop: contract.stop, target: contract.target } : null },
    proof: r.proof ?? null,
    // The fill and the result are the reader's own account; the agent's working stop is not shown to everybody.
    live: live && (seesPrices ? live : { ...live, stop: null }),
  };
}
export type SetupView = ReturnType<typeof forReader>;

