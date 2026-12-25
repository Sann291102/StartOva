import { averageVolume, ema, rsi, type Bar, type SetupSide } from '@startova/strategy-core';

/**
 * The proof beside a setup, in three groups that are never mixed: institutions at
 * the end of the day, institutions today, indicators. Pure. A reading that is
 * missing says so and leans nowhere; it never counts as agreement.
 */
export type ProofGroup = 'institutions_day' | 'institutions_today' | 'indicators';
export interface ProofItem {
  key: 'fii_dii' | 'participant_oi' | 'option_oi' | 'footprint' | 'vwap' | 'volume' | 'averages' | 'rsi';
  group: ProofGroup;
  label: string;
  /** What was read, in one sentence. */
  text: string;
  /** Which side the reading leans to; null when it leans nowhere or is missing. */
  leans: SetupSide | null;
  available: boolean;
  /** The day or moment the reading is of, as the source names it. */
  asOf: string | null;
}

const missing = (key: ProofItem['key'], group: ProofGroup, label: string): ProofItem => ({ key, group, label, text: 'Not available.', leans: null, available: false, asOf: null });
const crore = (n: number) => `₹${Math.abs(Math.round(n)).toLocaleString('en-IN')} crore`;

export function fiiDii(flow: { session: string | null; rows: Array<{ category: string; net: number | null }> } | null): ProofItem {
  const label = 'FII and DII, cash';
  const fii = flow?.rows.find((r) => r.category === 'FII')?.net ?? null, dii = flow?.rows.find((r) => r.category === 'DII')?.net ?? null;
  if (fii === null && dii === null) return missing('fii_dii', 'institutions_day', label);
  const say = (who: string, n: number | null) => (n === null ? `${who} not given` : `${who} ${n >= 0 ? 'bought' : 'sold'} ${crore(n)} more than they ${n >= 0 ? 'sold' : 'bought'}`);
  return { key: 'fii_dii', group: 'institutions_day', label, text: `${say('FII', fii)}. ${say('DII', dii)}. The whole market, not this stock.`, leans: fii === null || fii === 0 ? null : fii > 0 ? 'long' : 'short', available: true, asOf: flow!.session };
}

export function participantOi(p: { session: string | null; rows: Array<{ participant: string; futureIndexLong: number | null; futureIndexShort: number | null }> } | null): ProofItem {
  const label = 'FII in index futures';
  const f = p?.rows.find((r) => /FII|FPI/i.test(r.participant));
  const long = f?.futureIndexLong ?? null, short = f?.futureIndexShort ?? null;
  if (long === null || short === null || long + short <= 0) return missing('participant_oi', 'institutions_day', label);
  const share = Math.round((100 * long) / (long + short));
  return { key: 'participant_oi', group: 'institutions_day', label, text: `${share}% of their open index futures are long.`, leans: share >= 55 ? 'long' : share <= 45 ? 'short' : null, available: true, asOf: p!.session };
}

export interface ChainLeg { oi: number; previousOi: number }
export interface ChainStrike { strike: number; ce: ChainLeg | null; pe: ChainLeg | null }
/** Strikes on each side of price that are read. */
const NEAR = 5;

/** Open interest added or closed near price since yesterday: puts below, calls above. */
export function optionOi(chain: { spot: number | null; strikes: ChainStrike[]; at: string } | null): ProofItem {
  const label = 'Open interest near price';
  if (!chain?.spot) return missing('option_oi', 'institutions_today', label);
  const below = chain.strikes.filter((s) => s.strike <= chain.spot!).slice(-NEAR), above = chain.strikes.filter((s) => s.strike > chain.spot!).slice(0, NEAR);
  const change = (legs: Array<ChainLeg | null>) => {
    // A previous value of 0 on every strike means the source gave none.
    const known = legs.filter((l): l is ChainLeg => !!l && l.previousOi > 0);
    const before = known.reduce((s, l) => s + l.previousOi, 0);
    return before > 0 ? (100 * known.reduce((s, l) => s + l.oi - l.previousOi, 0)) / before : null;
  };
  const puts = change(below.map((s) => s.pe)), calls = change(above.map((s) => s.ce));
  if (puts === null || calls === null) return missing('option_oi', 'institutions_today', label);
  const say = (n: number) => (Math.abs(n) < 1 ? 'hardly changed' : `${n > 0 ? 'rose' : 'fell'} ${Math.abs(Math.round(n))}%`);
  const lean = puts - calls;
  return { key: 'option_oi', group: 'institutions_today', label, text: `Open interest ${say(puts)} at the put strikes below price and ${say(calls)} at the call strikes above it. Who holds it is not known.`, leans: Math.abs(lean) < 5 ? null : lean > 0 ? 'long' : 'short', available: true, asOf: chain.at };
}

/** Bought and sold volume inside the block. The side of each trade is an estimate of the recorder. */
export function footprintAt(rows: ReadonlyArray<{ minute: Date; levels: unknown }>, block: { top: number; bottom: number }): ProofItem {
  const label = 'Footprint at the block';
  let bought = 0, sold = 0, newest: Date | null = null;
  for (const r of rows) {
    for (const l of Array.isArray(r.levels) ? (r.levels as Array<{ price?: unknown; buyVolume?: unknown; sellVolume?: unknown }>) : []) {
      const price = Number(l?.price);
      if (!(price >= block.bottom && price <= block.top)) continue;
      bought += Number(l.buyVolume) || 0;
      sold += Number(l.sellVolume) || 0;
      if (!newest || r.minute > newest) newest = r.minute;
    }
  }
  if (!newest || bought + sold <= 0) return missing('footprint', 'institutions_today', label);
  const share = Math.round((100 * bought) / (bought + sold));
  return { key: 'footprint', group: 'institutions_today', label, text: `${share}% of the volume traded at the block was on the buying side, by estimate. No name is known.`, leans: share >= 55 ? 'long' : share <= 45 ? 'short' : null, available: true, asOf: newest.toISOString() };
}

const day = (t: number) => new Date(t + 330 * 60_000).toISOString().slice(0, 10);

/** The usual indicators, from the same closed candles as the setup. They support; they never start a setup. */
export function indicators(bars: readonly Bar[]): ProofItem[] {
  const last = bars[bars.length - 1], group = 'indicators' as const;
  if (!last) return [missing('vwap', group, 'VWAP'), missing('volume', group, 'Volume'), missing('averages', group, 'Averages'), missing('rsi', group, 'RSI')];
  const asOf = new Date(last.t).toISOString(), closes = bars.map((b) => b.c);
  let pv = 0, vol = 0;
  for (const b of bars) if (day(b.t) === day(last.t)) { pv += ((b.h + b.l + b.c) / 3) * b.v; vol += b.v; }
  const vwap = vol > 0 ? pv / vol : null;
  const usual = averageVolume(bars.slice(-21, -1).map((b) => ({ symbol: '', interval: '5m' as const, timestamp: new Date(b.t), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v })));
  const fast = bars.length >= 50 ? ema(closes, 20).at(-1)! : null, slow = bars.length >= 50 ? ema(closes, 50).at(-1)! : null;
  const strength = rsi(closes);
  return [
    vwap === null ? missing('vwap', group, 'VWAP') : { key: 'vwap', group, label: 'VWAP', text: `Price is ${last.c > vwap ? 'above' : last.c < vwap ? 'below' : 'at'} the average price of the day.`, leans: last.c > vwap ? 'long' : last.c < vwap ? 'short' : null, available: true, asOf },
    !(usual > 0) ? missing('volume', group, 'Volume') : { key: 'volume', group, label: 'Volume', text: `The last candle traded ${(last.v / usual).toFixed(1)} times its usual volume.`, leans: null, available: true, asOf },
    fast === null || slow === null ? missing('averages', group, 'Averages') : { key: 'averages', group, label: 'Averages', text: `The average of 20 candles is ${fast > slow ? 'above' : 'below'} the average of 50.`, leans: fast > slow ? 'long' : 'short', available: true, asOf },
    strength === null ? missing('rsi', group, 'RSI') : { key: 'rsi', group, label: 'RSI', text: `RSI is ${Math.round(strength)}${strength >= 70 ? ', a stretched rise' : strength <= 30 ? ', a stretched fall' : ''}.`, leans: null, available: true, asOf },
  ];
}
