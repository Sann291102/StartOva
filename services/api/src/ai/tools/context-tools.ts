import { analyseLiquidity, analyseStructure, atr, classifyProfile, composeSnapshot, quantRead, readBehaviour, unbroken, type QuantRead } from '@startova/strategy-core';
import { marketStatusAt } from '@startova/market-data';
import type { Candle } from '@startova/types';
import type { PrismaService } from '../../prisma/prisma.service';
import { drawingFacts, isStale, type ChartReading } from '../context/chart-reading';
import { okEnvelope, SAFE_SYMBOL_RE, unavailableEnvelope, type ToolEnvelope, type ToolFreshness } from './tool-envelope';

/**
 * What Tara can look up beside the chart: the structure and the statistics of any stored
 * instrument, what the Intelligence agents found on it, and the caller's own paper trades.
 *
 * All of it is worked out by code from stored rows. The functions take what they need, so
 * they can be tried without the rest of the application.
 */
const TIMEFRAMES = { '5m': 5, '15m': 15, '1h': 60, '1d': 1_440 } as const;
export type StructureTimeframe = keyof typeof TIMEFRAMES;
const BARS = 220;
/** Two missed bars while the market is open: what is stored is no longer of now. */
const MISSED = 3;

export const readSymbol = (v: unknown): string | null => { const s = typeof v === 'string' ? v.trim().toUpperCase() : ''; return SAFE_SYMBOL_RE.test(s) ? s : null; };
export const readTimeframe = (v: unknown): StructureTimeframe => { const s = typeof v === 'string' ? v.trim().toLowerCase() : ''; return s in TIMEFRAMES ? (s as StructureTimeframe) : '15m'; };

/** Bars of a symbol from the price service, or null when it has none or cannot be reached. */
export type AskBars = (symbol: string, timeframe: StructureTimeframe) => Promise<Candle[] | null>;
const HISTORY_DAYS = { '5m': 5, '15m': 12, '1h': 40, '1d': 420 } as const;
/** Shorter than a tool may take, so the stored bars can still answer. */
const ASK_TIMEOUT_MS = 5_000;
/** The bars the charts are drawn from. Read-only, one call for a question, and a fault is no bars. */
export const askBridge = (base: string): AskBars => async (symbol, timeframe) => {
  try {
    const res = await fetch(`${base}/candles?symbol=${encodeURIComponent(symbol)}&interval=${timeframe}&days=${HISTORY_DAYS[timeframe]}`, { headers: { 'x-startova-caller': 'api' }, signal: AbortSignal.timeout(ASK_TIMEOUT_MS) });
    const body = res.ok ? ((await res.json()) as { candles?: Array<Record<string, number>>; fault?: string; source?: string }) : null;
    if (!body || body.fault || body.source === 'error' || !Array.isArray(body.candles)) return null;
    return body.candles.map((c) => ({ timestamp: new Date(Number(c.timestamp)), open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close), volume: Number(c.volume) || 0 })).filter((c) => Number.isFinite(c.timestamp.getTime()) && c.low > 0 && c.high >= c.low && c.close >= c.low && c.close <= c.high).sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  } catch { return null; }
};
/** Fewer than this many bars say nothing, so the price service is asked. */
const LEAST_STORED = 25;

/**
 * The newest finished bars, oldest first: the stored ones, and those of the price service
 * when too few are stored or the newest stored one is not of today.
 */
export async function finishedBars(prisma: PrismaService, symbol: string, timeframe: StructureTimeframe, now: Date, most = BARS, ask?: AskBars): Promise<{ candles: Candle[]; source: string } | null> {
  const stored = await storedBars(prisma, symbol, timeframe, now, most), last = stored?.candles.at(-1)?.timestamp;
  if (!ask || (stored && stored.candles.length >= LEAST_STORED && last && (timeframe === '1d' ? now.getTime() - last.getTime() < 4 * 86_400_000 : istDay(last) === istDay(now)))) return stored;
  const live = onlyFinished((await ask(symbol, timeframe)) ?? [], timeframe, now).slice(-most);
  return live.length && (!last || live.length >= LEAST_STORED && live.at(-1)!.timestamp >= last) ? { candles: live, source: 'live-feed' } : stored;
}

/** The newest finished bars that are stored, oldest first. */
export async function storedBars(prisma: PrismaService, symbol: string, timeframe: StructureTimeframe, now: Date, most = BARS): Promise<{ candles: Candle[]; source: string } | null> {
  const rows = await prisma.candle.findMany({
    where: { instrument: { symbol }, timeframe }, orderBy: { bucketStart: 'desc' }, take: most + 1,
    select: { bucketStart: true, open: true, high: true, low: true, close: true, volume: true, source: true },
  });
  const candles = rows.map((c) => ({ timestamp: c.bucketStart, open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close), volume: Number(c.volume) })).filter((c) => c.close > 0 && c.high >= c.low).reverse();
  const finished = onlyFinished(candles, timeframe, now);
  return finished.length ? { candles: finished.slice(-most), source: `postgres-candle(${rows[0]!.source})` } : null;
}
/** A daily bar carries the date only: the one of today is finished at the close. */
const onlyFinished = (candles: readonly Candle[], timeframe: StructureTimeframe, now: Date) => candles.filter((c) => (timeframe === '1d' ? istDay(c.timestamp) < istDay(now) || marketStatusAt(now) === 'closed' : c.timestamp.getTime() + TIMEFRAMES[timeframe] * 60_000 <= now.getTime()));
const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

function freshnessOf(last: Date, timeframe: StructureTimeframe, now: Date): ToolFreshness {
  if (marketStatusAt(now) !== 'open') return 'closed';
  return timeframe !== '1d' && now.getTime() - last.getTime() > MISSED * TIMEFRAMES[timeframe] * 60_000 ? 'stale' : 'live';
}

const two = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n * 100) / 100);

/** The structure of an instrument as the agents measure it. For one that is not on the chart, or to set beside it. */
export async function marketStructure(prisma: PrismaService, args: Record<string, unknown>, now = new Date(), ask?: AskBars): Promise<ToolEnvelope<unknown>> {
  const tool = 'get_market_structure', symbol = readSymbol(args.symbol), timeframe = readTimeframe(args.timeframe);
  if (!symbol) return unavailableEnvelope(tool, 'validation', 'Invalid symbol.');
  const stored = await finishedBars(prisma, symbol, timeframe, now, BARS, ask);
  if (!stored || stored.candles.length < 20) return unavailableEnvelope(tool, 'postgres-candle', `Too few finished ${timeframe} bars of ${symbol} to read a structure (${stored?.candles.length ?? 0}, 20 needed).`);
  const { candles, source } = stored, last = candles.at(-1)!, s = composeSnapshot(symbol, candles, null, { vix: null, breadthRatio: null, optionChain: null }, { interval: timeframe === '1h' ? '1h' : timeframe, now });
  const structure = analyseStructure(candles), liquidity = analyseLiquidity(candles), behaviour = readBehaviour(structure, liquidity, { volumeVsAvg: s.volumeVsAvg, momentumScore: s.trendAnalysis?.momentumScore ?? null });
  const intraday = timeframe !== '1d', profile = intraday ? classifyProfile(s.sessionCandles, null, s.trendAnalysis ?? null) : null;
  return okEnvelope(tool, source, {
    symbol, timeframe, bars: candles.length, lastClose: last.close,
    structure: { state: structure.state === 'undefined' ? 'too few turns to name one' : structure.state, event: structure.event, direction: structure.eventDirection, lastSwingHigh: structure.lastSwingHigh && { price: structure.lastSwingHigh.price, at: structure.lastSwingHigh.timestamp.toISOString() }, lastSwingLow: structure.lastSwingLow && { price: structure.lastSwingLow.price, at: structure.lastSwingLow.timestamp.toISOString() } },
    behaviour: { read: behaviour.read === 'undefined' ? 'none' : behaviour.read, direction: behaviour.direction, evidence: behaviour.evidence.slice(0, 6) },
    session: intraday && s.trendAnalysis ? { changeFromOpenPct: two(s.trendAnalysis.sessionChangePct), direction: s.trendAnalysis.direction, regime: profile?.structure ?? null, profile: profile?.type ?? null, openingRange: s.openingRange && { high: s.openingRange.high, low: s.openingRange.low } } : null,
    indicators: { ema20: two(s.ema20), ema50: two(s.ema50), rsi14: two(s.rsi14), vwap: intraday ? two(s.vwap) : null, atr14: two(atr(candles)), volumeVsAverage: two(s.volumeVsAvg) },
  }, {
    asOf: last.timestamp.toISOString(), freshness: freshnessOf(last.timestamp, timeframe, now),
    note: 'Measured by the engine of the agents: a swing has two lower highs, or higher lows, on both sides. The chart marks fewer and larger turns, so for a drawing on the chart use the chart reading and not this.',
  });
}

/** The past of an instrument in numbers. Every share of cases comes with the number of cases. */
export async function quantContext(prisma: PrismaService, args: Record<string, unknown>, now = new Date(), ask?: AskBars): Promise<ToolEnvelope<unknown>> {
  const tool = 'get_quant_context', symbol = readSymbol(args.symbol);
  if (!symbol) return unavailableEnvelope(tool, 'validation', 'Invalid symbol.');
  const [own, index] = await Promise.all([finishedBars(prisma, symbol, '1d', now, 400, ask), symbol === 'NIFTY' ? null : finishedBars(prisma, 'NIFTY', '1d', now, 400, ask)]);
  const read = own && quantRead(own.candles, index ? { symbol: 'NIFTY', daily: index.candles } : undefined);
  if (!read) return unavailableEnvelope(tool, 'postgres-candle', `Too few finished daily bars of ${symbol} for statistics (${own ? unbroken(own.candles).length : 0}, 25 needed).`);
  const missing = [read.volatility.percentile === null && 'volatility_percentile_needs_80_days', read.losses === null && 'past_losses_need_100_days', symbol !== 'NIFTY' && !read.market && 'relation_to_index_needs_30_common_days'].filter((m): m is string => !!m);
  return okEnvelope(tool, own.source, { symbol, ...rounded(read), sentences: quantSentences(symbol, read) }, { asOf: read.asOf, freshness: freshnessOf(new Date(read.asOf), '1d', now), missingFields: missing, note: 'Counts of the past from daily bars, not adjusted for splits. None of them is a forecast.' });
}
const rounded = (r: QuantRead): QuantRead => JSON.parse(JSON.stringify(r, (_k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)));

/** The same numbers as sentences that can be said as they are. */
export function quantSentences(symbol: string, r: QuantRead): string[] {
  const out: string[] = [], n = (v: number, d = 1) => v.toFixed(d), v = r.volatility;
  if (v.usualDay !== null) out.push(`A usual day of ${symbol} is now about ${n(v.usualDay, 2)}% up or down.${r.move ? ` The last finished day moved ${n(Math.abs(r.move.changePct), 2)}% ${r.move.changePct >= 0 ? 'up' : 'down'}${r.move.timesUsual !== null ? `, ${n(r.move.timesUsual)} times that` : ''}.` : ''}`);
  if (v.close20 !== null) out.push(`Its 20-day volatility is ${n(v.close20)}% a year${v.percentile !== null ? `, higher than on ${Math.round(v.percentile)}% of the days of the past year (${v.state})` : ''}.`);
  for (const [name, b] of [['above the high', r.breakouts.up], ['below the low', r.breakouts.down]] as const) {
    if (!b) continue;
    const share = b.cases < 20 ? 'Too few to call it a share.' : `That is ${Math.round(100 * b.share)}%; with so many cases anything from ${Math.round(100 * b.range.low)}% to ${Math.round(100 * b.range.high)}% fits. Of all days, ${Math.round(100 * b.usual)}% were on that side of their own close ${b.after} days later.`;
    out.push(`In the stored past it closed ${name} of the ${b.lookback} days before ${b.cases} times, and ${b.after} days later it was still beyond that price ${b.held} times. ${share}`);
  }
  if (r.since) out.push(`Older bars are left out: the price jumped on ${r.since.slice(0, 10)} as it does at a split, and stored bars are not adjusted.`);
  if (r.losses) out.push(`On the worst one in twenty of ${r.losses.days} days it lost ${n(r.losses.oneInTwenty)}% or more, ${n(r.losses.averageBeyond)}% on average.`);
  if (r.market) out.push(`Over ${r.market.days} days its moves had a correlation of ${n(r.market.correlation, 2)} with ${r.market.symbol}, and a beta of ${n(r.market.beta, 2)}.`);
  return out;
}

/** What each agent found on one symbol, for and against. The state of a record, never a price or a trade. */
export async function agentObservations(prisma: PrismaService, args: Record<string, unknown>, agentOf: Record<string, string>, now = new Date()): Promise<ToolEnvelope<unknown>> {
  const tool = 'get_agent_observations', symbol = readSymbol(args.symbol);
  if (!symbol) return unavailableEnvelope(tool, 'validation', 'Invalid symbol.');
  const rows = await prisma.decisionRecord.findMany({ where: { symbol }, orderBy: { createdAt: 'desc' }, take: 40, select: { recordKey: true, side: true, state: true, summary: true, checks: true, ruleVersion: true, candleAt: true, scanAt: true } });
  if (!rows.length) return unavailableEnvelope(tool, 'decision-record', `The agents have no record of ${symbol}. They follow the stocks of the F&O list, not indices.`);
  const newest = (side: 'bull' | 'bear') => rows.find((r) => r.side === side && r.state !== 'invalidated') ?? rows.find((r) => r.side === side);
  const sides = (['bull', 'bear'] as const).flatMap((side) => {
    const r = newest(side);
    if (!r) return [];
    const votes = checksOf(r.checks).map((c) => ({ agent: agentOf[c.key] ?? 'structure-engine', check: c.label, vote: c.result === 'pass' ? 'agrees' as const : c.result === 'fail' ? 'disagrees' as const : 'silent' as const, detail: c.detail }));
    return [{ side: side === 'bull' ? 'bullish' : 'bearish', state: r.state, summary: r.summary, candleAt: r.candleAt.toISOString(), agrees: votes.filter((v) => v.vote === 'agrees').length, disagrees: votes.filter((v) => v.vote === 'disagrees').length, votes }];
  });
  const last = rows[0]!;
  return okEnvelope(tool, `decision-record(${last.ruleVersion})`, { symbol, sides, conflicts: conflictsOf(sides) }, { asOf: last.scanAt.toISOString(), freshness: marketStatusAt(now) !== 'open' ? 'closed' : now.getTime() - last.scanAt.getTime() > 20 * 60_000 ? 'stale' : 'live', note: 'A record describes structure. It is no signal, and it was not tested as a forecast.' });
}
function checksOf(raw: unknown): Array<{ key: string; label: string; result: string; detail: string }> {
  return (Array.isArray(raw) ? raw : []).slice(0, 12).flatMap((c: unknown) => { const x = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>; return typeof x.key === 'string' ? [{ key: x.key.slice(0, 48), label: String(x.label ?? x.key).slice(0, 96), result: String(x.result ?? 'not_assessed'), detail: String(x.detail ?? '').slice(0, 180) }] : []; });
}
/** Where the agents do not agree, said by code, so that no answer passes over it. */
function conflictsOf(sides: ReadonlyArray<{ side: string; state: string; agrees: number; disagrees: number; votes: ReadonlyArray<{ agent: string; check: string; vote: string; detail: string }> }>): string[] {
  const open = sides.filter((s) => s.state !== 'invalidated'), out = open.length > 1 ? ['There is an open bullish record and an open bearish one at the same time.'] : [];
  for (const s of open) {
    const no = s.votes.filter((v) => v.vote === 'disagrees'), yes = s.votes.filter((v) => v.vote === 'agrees');
    if (no.length && yes.length) out.push(`${s.side === 'bullish' ? 'Bullish' : 'Bearish'} record. For it: ${yes.map((v) => v.check).join(', ')}. Against it: ${no.map((v) => `${v.check} (${v.detail})`).join('; ')}.`);
  }
  return out;
}

const DAY_MS = 86_400_000;
/** The caller's own paper orders, and for those an agent placed on their account, what it recorded as the reason. */
export async function ownDecisions(prisma: PrismaService, userId: string, args: Record<string, unknown>, now = new Date()): Promise<ToolEnvelope<unknown>> {
  const tool = 'get_historical_decisions', symbol = args.symbol === undefined ? null : readSymbol(args.symbol), days = Math.min(30, Math.max(1, Math.floor(Number(args.days) || 7)));
  const orders = await prisma.order.findMany({
    where: { userId, status: 'FILLED', placedAt: { gte: new Date(now.getTime() - days * DAY_MS) }, ...(symbol ? { instrument: { symbol: { startsWith: symbol } } } : {}) }, orderBy: { placedAt: 'desc' }, take: 20,
    select: { placedAt: true, side: true, quantity: true, placedByAgent: true, instrument: { select: { symbol: true } }, executionIntent: { select: { strategyName: true, bias: true, rationale: true, evidence: true, status: true, outcome: { select: { result: true, exitReason: true } } } } },
  });
  if (!orders.length) return unavailableEnvelope(tool, 'own-paper-orders', `No filled paper order of yours${symbol ? ` in ${symbol}` : ''} in the last ${days} days.`);
  return okEnvelope(tool, 'own-paper-orders', orders.map((o) => {
    const checks = checksOf((o.executionIntent?.evidence as Record<string, unknown> | null)?.recordChecks);
    return {
      at: o.placedAt.toISOString(), symbol: o.instrument.symbol, side: o.side, quantity: o.quantity, placedBy: o.placedByAgent ? 'agent' : 'you',
      decision: o.executionIntent && { strategy: o.executionIntent.strategyName, view: o.executionIntent.bias, reason: o.executionIntent.rationale.slice(0, 3), supports: checks.filter((c) => c.result === 'pass').map((c) => `${c.label}: ${c.detail}`), against: checks.filter((c) => c.result === 'fail').map((c) => `${c.label}: ${c.detail}`), outcome: o.executionIntent.outcome && { result: o.executionIntent.outcome.result, exit: o.executionIntent.outcome.exitReason } },
    };
  }), { asOf: orders[0]!.placedAt.toISOString(), freshness: 'closed', note: 'Simulated orders of this account only. A losing trade that kept its rules on current data is no wrong decision.' });
}

/** The records of what Tara drew, as the page sent them with this question. */
export function drawingMetadata(chart: ChartReading | undefined): ToolEnvelope<unknown> {
  const tool = 'get_drawing_metadata';
  if (!chart) return unavailableEnvelope(tool, 'page-context', 'No chart of StartOva is open, so there is no drawing to read.');
  if (!chart.drawings.length && !chart.gone.length) return unavailableEnvelope(tool, 'page-context', `Nothing of yours is drawn on ${chart.symbol} ${chart.timeframe}.`, { asOf: chart.dataAsOf });
  return okEnvelope(tool, 'chart-studies', { symbol: chart.symbol, timeframe: chart.timeframe, drawings: chart.drawings, gone: chart.gone, sentences: drawingFacts(chart) }, { asOf: chart.dataAsOf, freshness: chart.fresh === 'closed' ? 'closed' : isStale(chart) ? 'stale' : 'live' });
}
