import { TRADING_DAYS, closeVolatility, mean } from './quant';

/**
 * The Quant bots: eight sums an option trader does in the head, and six fixed rules.
 *
 * Pure. A rule sees only what it is given: finished daily closes, and one option chain
 * with the trading days left. The same input gives the same answer, so a rule can be
 * tested, and every answer carries the numbers it was decided on. None of it is a
 * forecast, and no rule sells an option without a bought one behind it, because then
 * the largest loss could not be said beforehand.
 */

// ---------------------------------------------------------------- the eight sums

/** 1. One day's move in percent: IV / 16, as the root of 252 trading days is about 16. */
export const dayMovePct = (iv: number): number => iv / 16;
/** 2. To expiry it grows with the root of the days, not with the days. */
export const expiryMovePct = (iv: number, daysLeft: number): number => dayMovePct(iv) * Math.sqrt(daysLeft);
/** 3. What a straddle should cost at this IV. 0.8 is the average move as a part of one standard deviation. */
export const straddleAt = (spot: number, iv: number, daysLeft: number): number => 0.8 * spot * (iv / 100) * Math.sqrt(daysLeft / TRADING_DAYS);
/** 3. One standard deviation in points, read from the straddle's price. */
export const rangeOfStraddle = (straddle: number): number => 1.25 * straddle;
/** 4. The IV inside a straddle's price, in percent. */
export const ivOfStraddle = (straddle: number, spot: number, daysLeft: number): number => (100 * straddle * Math.sqrt(TRADING_DAYS / daysLeft)) / (0.8 * spot);
/** 5. What a day of waiting costs the one who holds the straddle, in points. */
export const waitingCost = (straddle: number, daysLeft: number): number => straddle / (2 * daysLeft);
export interface Greeks { delta: number; gamma: number; theta: number; vega: number }
/** 6. Profit in points from the four terms. `days` and `ivChange` (in IV points) may be 0. */
export function fourTerms(g: Greeks, move: number, days: number, ivChange: number): { delta: number; gamma: number; theta: number; vega: number; total: number } {
  const t = { delta: g.delta * move, gamma: 0.5 * g.gamma * move * move, theta: g.theta * days, vega: g.vega * ivChange };
  return { ...t, total: t.delta + t.gamma + t.theta + t.vega };
}
/** 7. Best and worst case of a bought spread, and of a sold condor whose two wings are equally wide. Points. */
export const debitSpread = (width: number, debit: number) => ({ maxLoss: debit, maxGain: width - debit });
export const condor = (width: number, credit: number) => ({ maxLoss: width - credit, maxGain: credit });

// ---------------------------------------------------------------- what a rule is given, and says

export interface ChainRow { strike: number; call: number | null; put: number | null; callIv?: number | null; putIv?: number | null; callGreeks?: Greeks | null; putGreeks?: Greeks | null }
export interface Chain { spot: number; daysLeft: number; rows: readonly ChainRow[] }
/** One line of the sheet a decision stands on. `held` is missing where the line only informs. */
export interface Check { label: string; value: string; held?: boolean }
export interface Leg { type: 'CE' | 'PE'; strike: number; side: 'BUY' | 'SELL'; price: number }
export type OptionDecision =
  | { act: 'trade'; why: string; checks: Check[]; legs: Leg[]; maxLoss: number; maxGain: number | null; breakEven: number[] }
  | { act: 'wait'; why: string; checks: Check[] };
/** The share of its own money an index bot wants to hold from the next open on. */
export interface StakeDecision { stake: number; why: string; checks: Check[] }

const points = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
const two = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n: number, d = 1) => `${n.toFixed(d)}%`;

/** The strike nearest to the index at which both prices are there. */
export function atTheMoney(c: Chain): { strike: number; straddle: number; row: ChainRow } | null {
  const row = c.rows.filter((r) => r.call !== null && r.put !== null && r.call > 0 && r.put > 0).sort((a, b) => Math.abs(a.strike - c.spot) - Math.abs(b.strike - c.spot))[0];
  // A strike far from the index is not at the money, and its two prices are no straddle.
  return row && Math.abs(row.strike - c.spot) <= c.spot * 0.005 ? { strike: row.strike, straddle: row.call! + row.put!, row } : null;
}

export interface SumLine { key: string; what: string; sum: string; value: string }
/** The one-minute check, on the chain as it is. `realVol` is NIFTY's own, from its last twenty days. */
export function oneMinuteCheck(c: Chain, realVol: number | null): { iv: number; straddle: number; range: number; strike: number; lines: SumLine[] } | null {
  const m = atTheMoney(c);
  if (!m || c.daysLeft < 1) return null;
  const n = c.daysLeft, iv = ivOfStraddle(m.straddle, c.spot, n), range = rangeOfStraddle(m.straddle), day = (dayMovePct(iv) / 100) * c.spot, toEnd = (expiryMovePct(iv, n) / 100) * c.spot;
  const g = m.row.callGreeks, held = g ? fourTerms(g, 200, 1, 0) : null, crush = g ? fourTerms(g, 200, 1, -3) : null;
  return {
    iv, straddle: m.straddle, range, strike: m.strike,
    lines: [
      { key: 'day', what: 'Range for one day', sum: 'IV / 16', value: `±${points(day)} points` },
      { key: 'expiry', what: 'Range to expiry', sum: `one day × √${n}`, value: `±${points(toEnd)} points` },
      { key: 'own', what: 'The market’s own range', sum: 'straddle × 1.25', value: `±${points(range)} points` },
      { key: 'iv', what: 'IV inside the price', sum: 'straddle / (0.8 × NIFTY) × √(252 / days)', value: pct(iv) },
      { key: 'real', what: 'How much NIFTY really moved', sum: 'last 20 days, for a year', value: realVol === null ? 'not enough days' : pct(realVol) },
      { key: 'wait', what: 'Cost of waiting a day', sum: 'straddle / (2 × days)', value: `${points(waitingCost(m.straddle, n))} points` },
      ...(held && crush ? [{ key: 'greeks', what: 'The call, if NIFTY rises 200 tomorrow', sum: 'delta + gamma + theta + vega', value: `${held.total >= 0 ? '+' : '−'}${points(Math.abs(held.total))}, or ${crush.total >= 0 ? '+' : '−'}${points(Math.abs(crush.total))} if IV falls by 3` }] : []),
    ],
  };
}

// ---------------------------------------------------------------- three rules on options

/** The strikes of NIFTY's weekly options stand 50 points apart; a wing is 200 points wide. */
export const WING = 200;
/** A spread may cost at most this part of its width: then it can earn one and a half times what it can lose. */
export const MOST_DEBIT = 0.4;
/** The range bot works two trading days before expiry. */
export const RANGE_DAYS = 2;
/** The stored history ends this far from the strike at the money, so the bot was never tested beyond it, which is in wild weeks. */
export const TESTED_REACH = 500;

const wait = (why: string, checks: Check[] = []): OptionDecision => ({ act: 'wait', why, checks });
const rowAt = (c: Chain, strike: number) => c.rows.find((r) => r.strike === strike) ?? null;
const good = (p: number | null | undefined): p is number => typeof p === 'number' && p > 0;

/** Sells the two strikes just outside the market's own range and buys the ones 200 points further. */
export function decideRange(c: Chain): OptionDecision {
  if (c.daysLeft !== RANGE_DAYS) return wait(`It works ${RANGE_DAYS} trading days before expiry. Today there are ${c.daysLeft}.`);
  const m = atTheMoney(c);
  if (!m) return wait('There is no price for the call and the put at the money.');
  const range = rangeOfStraddle(m.straddle), strikes = c.rows.map((r) => r.strike).sort((a, b) => a - b);
  const up = strikes.find((k) => k >= c.spot + range), down = [...strikes].reverse().find((k) => k <= c.spot - range);
  const checks: Check[] = [
    { label: 'Straddle at the money', value: `${two(m.straddle)} points` },
    { label: 'The market’s own range, straddle × 1.25', value: `${points(c.spot - range)} to ${points(c.spot + range)}` },
  ];
  if (up === undefined || down === undefined) return wait('No strike stands outside the range.', checks);
  if (Math.max(up + WING - m.strike, m.strike - down + WING) > TESTED_REACH) return wait('The range is wider than the bot was tested for. In such a wild week it stays out.', checks);
  const sc = rowAt(c, up)?.call, sp = rowAt(c, down)?.put, bc = rowAt(c, up + WING)?.call, bp = rowAt(c, down - WING)?.put;
  if (!good(sc) || !good(sp) || !good(bc) || !good(bp)) return wait('One of the four options has no price.', checks);
  const credit = sc + sp - bc - bp;
  const { maxLoss, maxGain } = condor(WING, credit);
  const paid = credit > 0 && maxLoss > 0;
  checks.push({ label: 'Collected', value: `${two(credit)} points`, held: paid }, { label: 'Largest loss, 200 − collected', value: `${two(maxLoss)} points`, held: paid });
  if (!paid) return wait('The four options together bring nothing in.', checks);
  return {
    act: 'trade', why: `It earns ${two(maxGain)} points if NIFTY ends between ${points(down)} and ${points(up)}.`, checks, maxLoss, maxGain, breakEven: [down - credit, up + credit],
    // The bought ones first, so that there is never a sold option without one behind it.
    legs: [{ type: 'CE', strike: up + WING, side: 'BUY', price: bc }, { type: 'PE', strike: down - WING, side: 'BUY', price: bp }, { type: 'CE', strike: up, side: 'SELL', price: sc }, { type: 'PE', strike: down, side: 'SELL', price: sp }],
  };
}

/** Buys the first spread in the direction of the 100-day average that costs 40% of its width or less. */
export function decideSpread(c: Chain, firstDayAfterExpiry: boolean, closes: readonly number[]): OptionDecision {
  if (!firstDayAfterExpiry) return wait('It works on the first trading day after an expiry.');
  if (closes.length < 100) return wait('It needs 100 finished days of NIFTY.');
  const last = closes[closes.length - 1]!, average = mean(closes.slice(-100)), up = last > average, type = up ? 'CE' : 'PE', way = up ? 1 : -1;
  const checks: Check[] = [{ label: `Last close ${points(last)}, 100-day average ${points(average)}`, value: up ? 'up' : 'down' }];
  const m = atTheMoney(c);
  if (!m) return wait('There is no price for the call and the put at the money.', checks);
  const price = (k: number) => { const r = rowAt(c, k); return up ? r?.call : r?.put; };
  const strikes = c.rows.map((r) => r.strike).filter((k) => (k - m.strike) * way >= 0).sort((a, b) => (a - b) * way);
  for (const k of strikes) {
    const near = price(k), far = price(k + way * WING);
    if (!good(near) || !good(far)) continue;
    const debit = near - far;
    if (debit <= 0 || debit > MOST_DEBIT * WING) continue;
    const { maxLoss, maxGain } = debitSpread(WING, debit);
    checks.push({ label: 'Price against its width of 200', value: pct((100 * debit) / WING), held: true }, { label: 'Largest loss, the price paid', value: `${two(maxLoss)} points`, held: true }, { label: 'Most it can earn', value: `${two(maxGain)} points` });
    return { act: 'trade', why: `NIFTY is ${up ? 'above' : 'below'} its 100-day average. This spread costs ${pct((100 * debit) / WING, 0)} of its width.`, checks, maxLoss, maxGain, breakEven: [k + way * debit], legs: [{ type, strike: k, side: 'BUY', price: near }, { type, strike: k + way * WING, side: 'SELL', price: far }] };
  }
  return wait('No spread of 200 points costs 40% of its width or less.', checks);
}

/** Buys the straddle when the market asks less than NIFTY has really moved. */
export function decideStraddle(c: Chain, firstDayAfterExpiry: boolean, closes: readonly number[]): OptionDecision {
  if (!firstDayAfterExpiry) return wait('It works on the first trading day after an expiry.');
  const m = atTheMoney(c), real = closeVolatility(closes, 20);
  if (!m) return wait('There is no price for the call and the put at the money.');
  if (real === null) return wait('It needs 21 finished days of NIFTY.');
  const iv = ivOfStraddle(m.straddle, c.spot, c.daysLeft), cheap = iv < real;
  const checks: Check[] = [
    { label: 'IV inside the straddle', value: pct(iv) },
    { label: 'How much NIFTY really moved, 20 days', value: pct(real), held: cheap },
    { label: 'Largest loss, the price paid', value: `${two(m.straddle)} points` },
    { label: 'Cost of waiting a day', value: `${two(waitingCost(m.straddle, c.daysLeft))} points` },
  ];
  if (!cheap) return wait('The straddle asks more than NIFTY has really moved. It is not cheap.', checks);
  return { act: 'trade', why: `The straddle asks ${pct(iv)}, and NIFTY really moved ${pct(real)}.`, checks, maxLoss: m.straddle, maxGain: null, breakEven: [m.strike - m.straddle, m.strike + m.straddle], legs: [{ type: 'CE', strike: m.strike, side: 'BUY', price: m.row.call! }, { type: 'PE', strike: m.strike, side: 'BUY', price: m.row.put! }] };
}

// ---------------------------------------------------------------- three rules on the index

const average = (closes: readonly number[], n: number) => mean(closes.slice(-n));

/** Wilder's strength index over two days, which reacts at once. */
export function rsi2(closes: readonly number[]): number {
  let up: number | null = null, down = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!, u = Math.max(d, 0), l = Math.max(-d, 0);
    if (up === null) { up = u; down = l; } else { up = (up + u) / 2; down = (down + l) / 2; }
  }
  return down === 0 ? 100 : 100 - 100 / (1 + (up ?? 0) / down);
}

/** The index rules need this many finished days. */
export const INDEX_DAYS = 101;

export function stakeTrend(closes: readonly number[]): StakeDecision {
  const last = closes[closes.length - 1]!, a = average(closes, 100), on = last > a;
  return { stake: on ? 1 : 0, why: on ? 'NIFTY closed above its 100-day average.' : 'NIFTY closed below its 100-day average.', checks: [{ label: 'Last close', value: two(last) }, { label: '100-day average', value: two(a), held: on }] };
}
export function stakeDip(closes: readonly number[], held: number): StakeDecision {
  const last = closes[closes.length - 1]!, long = average(closes, 100), short = average(closes, 5), r = rsi2(closes), inMarket = held > 0;
  if (inMarket) {
    const out = last > short;
    return { stake: out ? 0 : 1, why: out ? 'The recovery is here: NIFTY closed above its 5-day average.' : 'It waits for a close above the 5-day average.', checks: [{ label: 'Last close', value: two(last) }, { label: '5-day average', value: two(short), held: out }] };
  }
  const trend = last > long, dip = r < 10;
  return { stake: trend && dip ? 1 : 0, why: trend && dip ? 'A sharp short fall while the long trend is up.' : !trend ? 'The long trend is down, so a fall is not bought.' : 'There is no sharp fall to buy.', checks: [{ label: 'Above the 100-day average', value: `${two(last)} against ${two(long)}`, held: trend }, { label: 'RSI of two days, under 10', value: r.toFixed(1), held: dip }] };
}
/** Smaller when the index swings more. A change below a tenth is not worth its costs. */
export function stakeSteady(closes: readonly number[], held: number): StakeDecision {
  const vol = closeVolatility(closes, 20)!, want = Math.min(1, 12 / vol), change = Math.abs(want - held) > 0.1, stake = change ? want : held;
  return { stake, why: change ? `NIFTY swings ${pct(vol)} a year, so it holds ${pct(100 * want, 0)}.` : 'The change would be below a tenth, so nothing is traded.', checks: [{ label: 'Swing of the last 20 days, for a year', value: pct(vol) }, { label: 'Share for a steady 12%', value: pct(100 * want, 0), held: change }] };
}
