import { emitHeartbeat } from '@startova/ai-core';
import { autonomousIndianSpecs, dhanBucketStart, indianMarketState } from '@startova/market-data';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';

const INGEST_JOB = 'api-candle-ingestion';
const INGEST_INTERVAL_MS = Number(process.env.CANDLE_INGESTION_INTERVAL_MS ?? 5 * 60_000);
const BRIDGE_TIMEOUT_MS = 8_000;

export const INTRADAY_MAX_BACKFILL_DAYS = 90;
export const DAILY_MAX_BACKFILL_DAYS = 365;
export const INTRADAY_SYNC_DAYS = 5;
export const DAILY_SYNC_DAYS = 30;
/** Max age allowed before an active-session 15m series is flagged stale. */
export const INTRADAY_STALE_MS = 45 * 60_000;

interface BridgeCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  openInterest?: number;
}

export interface CandleIngestionStatus {
  enabled: boolean;
  running: boolean;
  symbols: string[];
  lastAttemptAt: string | null;
  lastSuccessfulIngestionAt: string | null;
  lastDurationMs: number | null;
  candlesWrittenLastPass: number;
  totalCandlesWritten: number;
  staleSymbols: Array<{ symbol: string; timeframe: string; ageMinutes: number | null }>;
  lastError: string | null;
  limits: {
    intradayMaxDays: number;
    dailyMaxDays: number;
    intradaySyncDays: number;
    dailySyncDays: number;
  };
}

function bridgeUrl(): string {
  return (process.env.DHAN_LIVE_URL || 'http://localhost:4600').replace(/\/$/, '');
}

/**
 * Drop Dhan zero-volume non-traded placeholder bars (open==high==low==close && volume===0)
 * and obviously malformed bars so the Postgres `Candle` table holds real bars only.
 */
export function isPlaceholderBar(bar: BridgeCandle): boolean {
  if (!(bar.close > 0 && bar.open > 0 && bar.high > 0 && bar.low > 0)) return true;
  return (bar.volume ?? 0) === 0 && bar.open === bar.high && bar.high === bar.low && bar.low === bar.close;
}

/** The symbols whose candles this service stores (Learning's historical examples read the same list). */
export function candleIngestionSymbols(): string[] {
  const base = autonomousIndianSpecs().map((s) => s.symbol);
  for (const extra of ['BANKEX', 'RELIANCE']) {
    if (!base.includes(extra)) base.push(extra);
  }
  return base;
}

/** Clamp requested backfill days strictly within supported Dhan API bounds. */
export function clampSyncDays(timeframe: '15m' | '1d', requestedDays: number): number {
  const max = timeframe === '1d' ? DAILY_MAX_BACKFILL_DAYS : INTRADAY_MAX_BACKFILL_DAYS;
  if (!Number.isFinite(requestedDays) || requestedDays < 1) return 1;
  return Math.min(max, Math.floor(requestedDays));
}

/**
 * Bounded, idempotent `15m` + `1d` Candle persistence from the coordinated
 * Dhan bridge (`:4600/candles`) into Postgres `Candle` (`source='dhan'`).
 *
 * Uses no WebSocket connection of its own (avoiding Dhan's 5-socket 805 limit)
 * and reads through `:4600`'s cached `candleGuard` sequentially so it adds near-zero
 * upstream load while keeping Postgres `Candle` fresh for Sentinel fallback,
 * SquareOff settlement, and historical analytics.
 */
@Injectable()
export class CandleIngestionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CandleIngestionService.name);
  private timer: NodeJS.Timeout | null = null;
  private syncing = false;
  private lastAttemptAt: Date | null = null;
  private lastSuccessfulIngestionAt: Date | null = null;
  private lastDurationMs: number | null = null;
  private candlesWrittenLastPass = 0;
  private totalCandlesWritten = 0;
  private staleSymbols: CandleIngestionStatus['staleSymbols'] = [];
  private lastError: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
  ) {}

  private enabled(): boolean {
    return (process.env.CANDLE_INGESTION_ENABLED ?? 'true').toLowerCase() !== 'false';
  }

  targetSymbols(): string[] {
    return candleIngestionSymbols();
  }

  onModuleInit(): void {
    if (!this.enabled()) {
      this.logger.log('CandleIngestionService disabled (CANDLE_INGESTION_ENABLED=false)');
      return;
    }
    this.leader.register(INGEST_JOB);
    this.timer = setInterval(() => void this.scheduledTick(), INGEST_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async scheduledTick(now: Date = new Date()): Promise<void> {
    if (!this.leader.isLeader(INGEST_JOB)) return;
    const session = indianMarketState(now);
    // Run during active session or pre/post close transition windows; skip overnight dormancy.
    if (session.isDormant && session.state !== 'POST_MARKET') {
      emitHeartbeat('api.candle-ingestion', 'dormant', {
        detail: session.reason,
        meta: { lastSuccessfulIngestionAt: this.lastSuccessfulIngestionAt?.toISOString() ?? null },
      });
      return;
    }
    await this.syncAll({ now });
  }

  async syncAll(options: { intradayDays?: number; dailyDays?: number; now?: Date } = {}): Promise<CandleIngestionStatus> {
    if (this.syncing) return this.status();
    this.syncing = true;
    const started = options.now ?? new Date();
    this.lastAttemptAt = started;
    const t0 = Date.now();
    let written = 0;
    const failures: string[] = [];

    try {
      const intradayDays = clampSyncDays('15m', options.intradayDays ?? INTRADAY_SYNC_DAYS);
      const dailyDays = clampSyncDays('1d', options.dailyDays ?? DAILY_SYNC_DAYS);
      const symbols = this.targetSymbols();

      const instruments = await this.prisma.instrument.findMany({
        where: { symbol: { in: symbols } },
        select: { id: true, symbol: true },
      });
      const idBySymbol = new Map(instruments.map((i) => [i.symbol.toUpperCase(), i.id]));

      for (const symbol of symbols) {
        const instrumentId = idBySymbol.get(symbol.toUpperCase());
        if (!instrumentId) continue;

        for (const [tf, days] of [
          ['15m', intradayDays],
          ['1d', dailyDays],
        ] as const) {
          try {
            written += await this.syncSymbolTimeframe(instrumentId, symbol, tf, days);
          } catch (err) {
            failures.push(`${symbol} ${tf}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }

      this.candlesWrittenLastPass = written;
      this.totalCandlesWritten += written;
      this.lastDurationMs = Date.now() - t0;
      this.staleSymbols = await this.computeStaleSymbols(started);
      this.lastError = failures.length > 0 ? failures.slice(0, 3).join('; ') : null;

      if (written > 0 || failures.length === 0) {
        this.lastSuccessfulIngestionAt = new Date();
      }

      const healthState = failures.length === 0 ? 'ok' : written > 0 ? 'degraded' : 'error';
      emitHeartbeat('api.candle-ingestion', healthState, {
        detail: `${written} candle(s) synced across ${symbols.length} Indian instrument(s)` + (failures.length ? ` (${failures.length} err)` : ''),
        meta: {
          lastSuccessfulIngestionAt: this.lastSuccessfulIngestionAt?.toISOString() ?? null,
          staleCount: this.staleSymbols.length,
        },
      });
    } finally {
      this.syncing = false;
    }

    return this.status();
  }

  private async syncSymbolTimeframe(
    instrumentId: string,
    symbol: string,
    timeframe: '15m' | '1d',
    days: number,
  ): Promise<number> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), BRIDGE_TIMEOUT_MS);
    try {
      const url = `${bridgeUrl()}/candles?symbol=${encodeURIComponent(symbol)}&interval=${timeframe}&days=${days}`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'x-startova-caller': 'api' },
      });
      if (!res.ok) throw new Error(`bridge HTTP ${res.status}`);
      const json = (await res.json()) as { candles?: BridgeCandle[]; source?: string; error?: string };
      if (json.source === 'error') throw new Error(json.error ?? 'bridge fault');
      if (json.source !== 'dhan' || !Array.isArray(json.candles)) return 0;

      let written = 0;
      const isDaily = timeframe === '1d';
      for (const bar of json.candles) {
        if (isPlaceholderBar(bar)) continue;
        // Bridge timestamps are epoch ms (UTC instant of IST session bar);
        // dhanBucketStart expects epoch seconds.
        const bucketStart = dhanBucketStart(Math.floor(bar.timestamp / 1000), isDaily);
        await this.prisma.candle.upsert({
          where: {
            instrumentId_timeframe_bucketStart: { instrumentId, timeframe, bucketStart },
          },
          create: {
            instrumentId,
            timeframe,
            bucketStart,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: BigInt(Math.round(bar.volume ?? 0)),
            openInterest: bar.openInterest != null ? BigInt(Math.round(bar.openInterest)) : null,
            source: 'dhan',
          },
          update: {
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: BigInt(Math.round(bar.volume ?? 0)),
            openInterest: bar.openInterest != null ? BigInt(Math.round(bar.openInterest)) : null,
            source: 'dhan',
          },
        });
        written += 1;
      }
      return written;
    } finally {
      clearTimeout(timer);
    }
  }

  async computeStaleSymbols(now: Date = new Date()): Promise<CandleIngestionStatus['staleSymbols']> {
    const symbols = this.targetSymbols();
    const session = indianMarketState(now);
    if (!session.isTradingDay || session.isDormant) return [];

    const instruments = await this.prisma.instrument.findMany({
      where: { symbol: { in: symbols } },
      select: { id: true, symbol: true },
    });
    const out: CandleIngestionStatus['staleSymbols'] = [];
    for (const inst of instruments) {
      const latest15m = await this.prisma.candle.findFirst({
        where: { instrumentId: inst.id, timeframe: '15m' },
        orderBy: { bucketStart: 'desc' },
        select: { bucketStart: true },
      });
      if (!latest15m) {
        out.push({ symbol: inst.symbol, timeframe: '15m', ageMinutes: null });
        continue;
      }
      const ageMs = now.getTime() - latest15m.bucketStart.getTime();
      if ((session.state === 'OPENING' || session.state === 'ACTIVE_MARKET') && ageMs > INTRADAY_STALE_MS) {
        out.push({ symbol: inst.symbol, timeframe: '15m', ageMinutes: Math.round(ageMs / 60_000) });
      }
    }
    return out;
  }

  status(): CandleIngestionStatus {
    return {
      enabled: this.enabled(),
      running: this.syncing,
      symbols: this.targetSymbols(),
      lastAttemptAt: this.lastAttemptAt?.toISOString() ?? null,
      lastSuccessfulIngestionAt: this.lastSuccessfulIngestionAt?.toISOString() ?? null,
      lastDurationMs: this.lastDurationMs,
      candlesWrittenLastPass: this.candlesWrittenLastPass,
      totalCandlesWritten: this.totalCandlesWritten,
      staleSymbols: [...this.staleSymbols],
      lastError: this.lastError,
      limits: {
        intradayMaxDays: INTRADAY_MAX_BACKFILL_DAYS,
        dailyMaxDays: DAILY_MAX_BACKFILL_DAYS,
        intradaySyncDays: INTRADAY_SYNC_DAYS,
        dailySyncDays: DAILY_SYNC_DAYS,
      },
    };
  }
}
