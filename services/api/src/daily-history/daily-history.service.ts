import { emitHeartbeat } from '@startova/ai-core';
import { dhanBucketStart, indianMarketState, istClockParts, istDateKey, isTradingDay } from '@startova/market-data';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';
import { MarketPriceService } from '../sim/market-price.service';
import { structureUniverse } from '../workstation/market-intel';
import { CompanyEventsService } from './company-events.service';
import { type DailyBar, type DailyFigures, dayKey, figuresOf, pastWasRewritten } from './daily-figures';

export const DAILY_HISTORY_JOB = 'api-daily-history';
const COMPONENT = 'api.daily-history';
const TICK_MS = 60_000;
const DAY = 86_400_000;
/** Three years at the first read: one call to Dhan, whatever the length. After that a month, to fill holes. */
export const FIRST_DAYS = 1_095;
export const NEXT_DAYS = 30;
/** The exchange sends the day's final candle some minutes after the close at 15:30. */
const FINAL_MINUTE = 16 * 60;
/** After a rate-limit answer nothing is asked for this long: the live prices share the same Dhan account. */
const REST_MS = 30 * 60_000;
const TIMEOUT_MS = 20_000;
const FIGURES_TTL_MS = 60_000;
/** The indices of Home and Markets. An index has no volume. */
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];

/** Its own switch: it spends the Dhan quota for history. */
export const dailyHistoryEnabled = (env: NodeJS.ProcessEnv = process.env) => (env.DAILY_HISTORY ?? '').trim().toLowerCase() === 'on';
/** Time between two reads. Never below one second, whatever is set. */
export function paceMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.DAILY_HISTORY_PACE_MS ?? 10_000);
  return Number.isFinite(n) ? Math.max(1_000, n) : 10_000;
}

/** The newest session whose candle is final: today from 16:00 IST on a trading day, else the trading day before. */
export function finishedDay(now: Date): string {
  const clock = istClockParts(now);
  let at = now;
  if (!isTradingDay(at) || clock.hour * 60 + clock.minute < FINAL_MINUTE) {
    do at = new Date(at.getTime() - DAY); while (!isTradingDay(at));
  }
  return istDateKey(at);
}

/** The account's quota belongs to the live prices from the pre-open on. */
const marketRuns = (now: Date) => ['PRE_OPEN', 'OPENING', 'ACTIVE_MARKET'].includes(indianMarketState(now).state);

/** The session whose prices the screens show now: today from 09:00 IST on a trading day, else the trading day before. */
export function shownSession(now: Date): number {
  const clock = istClockParts(now);
  let at = now;
  if (!isTradingDay(at) || clock.hour < 9) do at = new Date(at.getTime() - DAY); while (!isTradingDay(at));
  return Date.parse(`${istDateKey(at)}T00:00:00Z`);
}

export interface HistoryRow { symbol: string; readFor: string | null; reason: string | null }
/** Names whose newest finished session was not asked for yet. Names never read come last, so one new name never delays the day. */
export function dueNames(universe: readonly string[], rows: ReadonlyMap<string, HistoryRow>, day: string): string[] {
  const due = universe.filter((s) => rows.get(s)?.readFor !== day);
  return [...due.filter((s) => rows.has(s)), ...due.filter((s) => !rows.has(s))];
}

/** Nothing more is asked in this pass: too many questions, or a token that has ended. */
class StopAsking extends Error {}
interface BridgeBar { timestamp: number; open: number; high: number; low: number; close: number; volume?: number }
const bridge = () => (process.env.DHAN_LIVE_URL || 'http://localhost:4600').replace(/\/$/, '');

/**
 * One closing row a day for every F&O stock and the headline indices, in `Candle` (1d, source `dhan`).
 *
 * It asks the same bridge as every chart and opens no connection of its own. It works only while the market is closed,
 * one name every ten seconds, on the leader alone, and stops for half an hour at the first rate-limit answer. What is
 * done is in `DailyHistoryState`, so a restart goes on where it stopped, and a name without rows has a written reason.
 */
@Injectable()
export class DailyHistoryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DailyHistoryService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;
  private restUntil = 0;
  /** How often a name failed for a day. */
  private readonly tries = new Map<string, number>();
  /** Of this process alone, safe to lose. */
  private cache: { at: number; figures: Promise<Map<string, DailyFigures>> } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
    private readonly prices: MarketPriceService,
    private readonly events: CompanyEventsService,
  ) {}

  onModuleInit(): void {
    if (!dailyHistoryEnabled()) return;
    this.leader.register(DAILY_HISTORY_JOB);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(now = new Date()): Promise<void> {
    if (this.running || Date.now() < this.restUntil || !this.leader.isLeader(DAILY_HISTORY_JOB)) return;
    if (marketRuns(now)) return;
    await this.events.keep().catch((err: unknown) => this.logger.warn(`board meetings: ${message(err)}`));
    await this.pass(now).catch((err: unknown) => this.logger.warn(`daily history: ${message(err)}`));
  }

  /** Reads what is due. Ends early when the market opens, the lease is lost, the process stops, or Dhan says "too many". */
  async pass(now = new Date(), wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms).unref?.()), clock: () => Date = () => new Date()): Promise<{ read: number; bars: number; failed: number }> {
    this.running = true;
    const done = { read: 0, bars: 0, failed: 0 };
    try {
      const day = finishedDay(now);
      for (const key of [...this.tries.keys()]) if (!key.startsWith(day)) this.tries.delete(key);
      const universe = await this.universe();
      const rows = new Map((await this.prisma.dailyHistoryState.findMany({ where: { symbol: { in: universe } }, select: { symbol: true, readFor: true, reason: true } })).map((r) => [r.symbol, r]));
      const due = dueNames(universe, rows, day);
      for (const symbol of due) {
        if (this.stopped || !this.leader.isLeader(DAILY_HISTORY_JOB) || marketRuns(clock())) break;
        if (done.read + done.failed > 0) await wait(paceMs());
        try {
          done.bars += await this.readOne(symbol, day);
          done.read += 1;
        } catch (err) {
          if (err instanceof StopAsking) {
            this.restUntil = Date.now() + REST_MS;
            this.logger.warn(`daily history rests for 30 minutes after ${done.read} names: ${err.message}`);
            break;
          }
          // The name stays due and is asked again in the next pass, three times a day at most.
          done.failed += 1;
          const tries = (this.tries.get(`${day} ${symbol}`) ?? 0) + 1;
          this.tries.set(`${day} ${symbol}`, tries);
          await this.note(symbol, { reason: message(err).slice(0, 200), ...(tries >= 3 ? { readFor: day } : {}) });
        }
      }
      if (done.read > 0) this.cache = null;
      if (due.length > 0) emitHeartbeat(COMPONENT, done.failed === 0 ? 'ok' : done.read > 0 ? 'degraded' : 'error', { detail: `${done.read} of ${due.length} names read for ${day}, ${done.bars} candles kept, ${done.failed} failed` });
    } finally {
      this.running = false;
    }
    return done;
  }

  private async universe(): Promise<string[]> {
    const res = await fetch(`${bridge()}/quotes`, { headers: { 'x-startova-caller': 'api' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`the bridge answered ${res.status} for the list of stocks`);
    return [...INDICES, ...structureUniverse((await res.json()) as never)];
  }

  private async candles(symbol: string, days: number, last: string): Promise<DailyBar[]> {
    const res = await fetch(`${bridge()}/candles?symbol=${encodeURIComponent(symbol)}&interval=1d&days=${days}`, { headers: { 'x-startova-caller': 'api' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 429) throw new StopAsking('429');
    if (!res.ok) throw new Error(`the bridge answered ${res.status}`);
    const body = (await res.json()) as { candles?: BridgeBar[]; source?: string; fault?: string; error?: string };
    if (body.fault === 'rate-limit' || body.fault === 'auth') throw new StopAsking(`${body.fault}: ${body.error ?? ''}`);
    if (body.source === 'error') throw new Error(body.error ?? 'the bridge could not read it');
    const byDay = new Map<number, DailyBar>();
    for (const b of body.candles ?? []) {
      const at = dhanBucketStart(Math.floor(b.timestamp / 1000), true).getTime();
      const whole = [b.open, b.high, b.low, b.close].every((n) => Number.isFinite(n) && n > 0) && b.high >= b.low;
      // A day that is still running is no closing row.
      if (whole && dayKey(at) <= last) byDay.set(at, { at, open: b.open, high: b.high, low: b.low, close: b.close, volume: Math.max(0, Math.round(b.volume ?? 0)) });
    }
    return [...byDay.values()].sort((a, b) => a.at - b.at);
  }

  private async readOne(symbol: string, day: string): Promise<number> {
    const { id } = await this.prices.resolveInstrument(symbol);
    const stored = new Map((await this.prisma.candle.findMany({ where: { instrumentId: id, timeframe: '1d', source: 'dhan', bucketStart: { gte: new Date(Date.now() - (NEXT_DAYS + 15) * DAY) } }, select: { bucketStart: true, close: true } })).map((c) => [c.bucketStart.getTime(), Number(c.close)]));
    const known = await this.prisma.dailyHistoryState.findUnique({ where: { symbol }, select: { bars: true } });
    const first = !known || known.bars === 0 || stored.size === 0;
    let bars = await this.candles(symbol, first ? FIRST_DAYS : NEXT_DAYS, day);
    if (!first && pastWasRewritten(stored, bars)) {
      this.logger.log(`${symbol}: the past was rewritten (split or bonus), read again as a whole`);
      bars = await this.candles(symbol, FIRST_DAYS, day);
      await this.prisma.candle.deleteMany({ where: { instrumentId: id, timeframe: '1d', source: 'dhan', bucketStart: { lt: new Date(bars[0]?.at ?? 0) } } });
    }
    if (bars.length > 0) await this.keep(id, bars);
    const [span, total] = [{ firstBar: bars[0]?.at, lastBar: bars[bars.length - 1]?.at }, await this.prisma.candle.count({ where: { instrumentId: id, timeframe: '1d', source: 'dhan' } })];
    const lastDay = span.lastBar === undefined ? null : dayKey(span.lastBar);
    await this.note(symbol, {
      readFor: day,
      bars: total,
      ...(first && span.firstBar !== undefined ? { firstBar: new Date(span.firstBar) } : {}),
      ...(span.lastBar !== undefined ? { lastBar: new Date(span.lastBar) } : {}),
      reason: lastDay === null ? 'Dhan has no daily candles for this name' : lastDay < day ? `not traded since ${lastDay}` : null,
    });
    return bars.length;
  }

  /** One statement for all days. A row that is there takes the newer figures. */
  private async keep(instrumentId: string, bars: readonly DailyBar[]): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO "Candle" ("id", "instrumentId", "timeframe", "bucketStart", "open", "high", "low", "close", "volume", "source")
      SELECT gen_random_uuid()::text, ${instrumentId}, '1d', to_timestamp(t.at / 1000.0) AT TIME ZONE 'UTC', t.o, t.h, t.l, t.c, t.v::bigint, 'dhan'
      FROM unnest(${bars.map((b) => b.at)}::double precision[], ${bars.map((b) => b.open)}::double precision[], ${bars.map((b) => b.high)}::double precision[],
                  ${bars.map((b) => b.low)}::double precision[], ${bars.map((b) => b.close)}::double precision[], ${bars.map((b) => b.volume)}::double precision[]) AS t(at, o, h, l, c, v)
      ON CONFLICT ("instrumentId", "timeframe", "bucketStart") DO UPDATE
      SET "open" = EXCLUDED."open", "high" = EXCLUDED."high", "low" = EXCLUDED."low", "close" = EXCLUDED."close", "volume" = EXCLUDED."volume", "source" = 'dhan'`;
  }

  private async note(symbol: string, data: { readFor?: string; bars?: number; firstBar?: Date; lastBar?: Date; reason: string | null }): Promise<void> {
    await this.prisma.dailyHistoryState.upsert({ where: { symbol }, create: { symbol, ...data }, update: data });
  }

  /** The figures of every stored name, worked out once a minute at most. */
  figures(now = new Date()): Promise<Map<string, DailyFigures>> {
    if (this.cache && Date.now() - this.cache.at < FIGURES_TTL_MS) return this.cache.figures;
    // The reading itself is shared: many who ask together read once.
    const figures = this.readFigures(now);
    this.cache = { at: Date.now(), figures };
    figures.catch(() => { this.cache = null; });
    return figures;
  }

  private async readFigures(now: Date): Promise<Map<string, DailyFigures>> {
    const rows = await this.prisma.$queryRaw<Array<{ symbol: string; at: Date; open: number; high: number; low: number; close: number; volume: number }>>`
      SELECT i."symbol", c."bucketStart" AS at, c."open"::float8 AS open, c."high"::float8 AS high, c."low"::float8 AS low, c."close"::float8 AS close, c."volume"::float8 AS volume
      FROM "DailyHistoryState" s
      JOIN "Instrument" i ON i."symbol" = s."symbol"
      JOIN "Candle" c ON c."instrumentId" = i."id" AND c."timeframe" = '1d' AND c."source" = 'dhan'
      WHERE s."bars" > 0 AND c."bucketStart" > now() - interval '400 days'
      ORDER BY i."symbol", c."bucketStart"`;
    const bars = new Map<string, DailyBar[]>();
    for (const r of rows) {
      const list = bars.get(r.symbol) ?? [];
      list.push({ at: r.at.getTime(), open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume });
      bars.set(r.symbol, list);
    }
    const figures = new Map<string, DailyFigures>();
    const session = shownSession(now);
    for (const [symbol, list] of bars) { const f = figuresOf(list, session); if (f) figures.set(symbol, f); }
    return figures;
  }

  /** For the screens: the figures, and how far the collection is. */
  async forScreens(): Promise<{ enabled: boolean; day: string | null; names: Record<string, DailyFigures> }> {
    const figures = await this.figures();
    const days = [...figures.values()].map((f) => f.day).sort();
    return { enabled: dailyHistoryEnabled(), day: days[days.length - 1] ?? null, names: Object.fromEntries(figures) };
  }
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
