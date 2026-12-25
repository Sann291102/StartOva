import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';
import { sectorUniverse } from './market-intel';
import { MarketIntelService } from './market-intel.service';
import { structureScanEnabled } from './structure-view';

export const SECTOR_MAP_JOB = 'workstation-sector-map';
/** Written on each row. A row of an older reader (without the market value) is due once. */
export const SECTOR_SOURCE = 'dhan-companyinfo-v2';
/** A classification changes rarely; once a week is plenty. */
export const SECTOR_REFRESH_MS = 7 * 24 * 60 * 60_000;
const TICK_MS = 60_000;
/** Lookups per tick, one at a time: ~225 stocks fill in about seven minutes. */
const BATCH = 30;
/** Gap between lookups, so the map never competes with candles for Dhan's shared rate budget. */
const GAP_MS = 1_500;
const LOOKUP_TIMEOUT_MS = 10_000;
/** A stock Dhan gave no sector for is asked again after this, not every minute. */
export const RETRY_AFTER_MS = 6 * 60 * 60_000;
/** Per-process read cache of the whole map. Safe to lose. */
const CACHE_TTL_MS = 60_000;
const MAX_LABEL = 80;

/** Its own switch (`SECTOR_MAP`); without one it follows the structure scan, as before. */
export function sectorMapEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.SECTOR_MAP ?? '').trim().toLowerCase();
  return v === 'on' || (v !== 'off' && structureScanEnabled(env));
}

export interface SectorInfo {
  sector: string;
  industry: string | null;
  /** Crore rupees; null when Dhan publishes none. */
  marketCapCr: number | null;
}
export interface StockClass extends SectorInfo {
  symbol: string;
}

/** Sector, industry and market value from a bridge `/companyinfo` body; null when the body carries no usable sector. */
export function parseSectorInfo(body: unknown): SectorInfo | null {
  const co = (body as { info?: { sections?: { CO?: Record<string, unknown> } } } | null)?.info?.sections?.CO;
  if (!co || typeof co !== 'object') return null;
  const label = (v: unknown): string | null => {
    if (typeof v !== 'string') return null;
    const s = v.replace(/\s+/g, ' ').trim();
    return s.length > 0 && s.length <= MAX_LABEL ? s : null;
  };
  const sector = label(co.SECTOR);
  if (!sector) return null;
  const cap = typeof co.MARKET_CAP === 'string' && co.MARKET_CAP.trim() !== '' ? Number(co.MARKET_CAP) : NaN;
  return { sector, industry: label(co.INDUSTRY), marketCapCr: Number.isFinite(cap) && cap > 0 ? cap : null };
}

/** Symbols to look up: not in the map, or older than the refresh window. Unmapped ones first. */
export function dueSymbols(universe: string[], stored: Map<string, Date>, now: number, limit = BATCH): string[] {
  const missing = universe.filter((s) => !stored.has(s));
  const stale = universe.filter((s) => {
    const at = stored.get(s);
    return at !== undefined && now - at.getTime() > SECTOR_REFRESH_MS;
  });
  return [...missing, ...stale].slice(0, limit);
}

/**
 * The stock-to-sector map behind sector agreement and sector breadth.
 *
 * Source: Dhan company info through the live-feed bridge (`/companyinfo`,
 * section CO), the same call the research pages make. It spends Dhan quota, so
 * it runs only where `SECTOR_MAP` or the structure scan is on, on the leader only, one lookup every 1.5 s. A stock with no sector in the
 * answer is simply left out; nothing is guessed. The stocks are those of the
 * feed, so one that is added there is classified within minutes by itself.
 */
@Injectable()
export class SectorMapService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SectorMapService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private cache: { at: number; rows: StockClass[]; map: Map<string, string> } | null = null;
  /** When a stock last had no sector in the answer. Per process and safe to lose. */
  private readonly unanswered = new Map<string, number>();
  private warned = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
    private readonly market: MarketIntelService,
  ) {}

  onModuleInit(): void {
    if (!sectorMapEnabled()) return;
    this.leader.register(SECTOR_MAP_JOB);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** symbol → sector, from the stored map. Empty (never thrown) when the table is unreadable. */
  async sectorOf(): Promise<Map<string, string>> {
    return (await this.load()).map;
  }

  /** The whole stored map: sector, industry and market value. Empty when the table is unreadable. */
  async classes(): Promise<StockClass[]> {
    return (await this.load()).rows;
  }

  private async load(): Promise<{ rows: StockClass[]; map: Map<string, string> }> {
    if (this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) return this.cache;
    try {
      const rows = await this.prisma.stockSector.findMany({ select: { symbol: true, sector: true, industry: true, marketCapCr: true }, orderBy: { symbol: 'asc' } });
      this.cache = { at: Date.now(), rows, map: new Map(rows.map((r) => [r.symbol, r.sector] as const)) };
      return this.cache;
    } catch (err) {
      this.warnOnce(err);
      return { rows: [], map: new Map() };
    }
  }

  async tick(now: number = Date.now()): Promise<number> {
    if (this.running || !this.leader.isLeader(SECTOR_MAP_JOB)) return 0;
    this.running = true;
    let stored = 0;
    try {
      const universe = sectorUniverse(await this.market.feed()).filter((s) => now - (this.unanswered.get(s) ?? -Infinity) >= RETRY_AFTER_MS);
      const rows = await this.prisma.stockSector.findMany({ select: { symbol: true, fetchedAt: true, source: true } });
      const due = dueSymbols(universe, new Map(rows.map((r) => [r.symbol, r.source === SECTOR_SOURCE ? r.fetchedAt : new Date(0)] as const)), now);
      for (const symbol of due) {
        const info = await this.lookup(symbol);
        if (info === 'stop') break;
        if (info && info !== 'failed') {
          this.unanswered.delete(symbol);
          const data = { ...info, source: SECTOR_SOURCE, fetchedAt: new Date() };
          await this.prisma.stockSector.upsert({ where: { symbol }, create: { symbol, ...data }, update: data });
          stored += 1;
        } else if (info === null) {
          this.unanswered.set(symbol, now);
        }
        await new Promise((r) => setTimeout(r, GAP_MS));
      }
      if (stored > 0) {
        this.cache = null;
        this.logger.log(`sector map: ${stored} stock(s) classified (${rows.length} known before)`);
      }
    } catch (err) {
      this.warnOnce(err);
    } finally {
      this.running = false;
    }
    return stored;
  }

  /**
   * One lookup. Null when the answer names no sector, 'failed' when there was
   * no answer (asked again next minute), 'stop' on a rate-limit or credential
   * fault so the rest wait for the next tick.
   */
  private async lookup(symbol: string): Promise<SectorInfo | null | 'failed' | 'stop'> {
    try {
      const res = await fetch(`${this.market.bridgeBase()}/companyinfo?symbol=${encodeURIComponent(symbol)}&metrics=CO`, {
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      });
      if (!res.ok) return 'failed';
      const body = (await res.json()) as { fault?: unknown } | null;
      if (body && (body.fault === 'rate-limit' || body.fault === 'auth')) return 'stop';
      if (body?.fault) return 'failed';
      return parseSectorInfo(body);
    } catch {
      return 'failed';
    }
  }

  private warnOnce(err: unknown): void {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(`sector map unavailable: ${(err as Error).message.split('\n')[0]}`);
  }
}
