import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';
import { istDayKey } from '../sim/ist-time.util';
import { BoardRanks, EvidenceRecordService, boardRanks } from './evidence-record.service';
import { computeMarketIntel, structureIndexUniverse, structureUniverse } from './market-intel';
import { MarketIntelService } from './market-intel.service';
import { CANDLE_MS, STRUCTURE_RULES_VERSION, analyseStructure, type Candle, type Zone } from './structure-engine';
import { structureScanEnabled } from './structure-view';

export const STRUCTURE_SCAN_JOB = 'workstation-structure-scan';
/** How often the loop wakes to see whether a new 5-minute candle has closed. */
const TICK_MS = 30_000;
/** Settling time after a candle's close before the bridge is asked for it. */
const SETTLE_MS = 20_000;
/** Symbols fetched at once. The bridge queues Dhan calls behind its own limiter; this keeps us gentle. */
const CONCURRENCY = 2;
const CANDLE_TIMEOUT_MS = 10_000;
/** Newest zones kept per symbol per scan; older ones stay as stored. */
const ZONES_PER_SYMBOL = 10;
/** Intraday days asked of the bridge: <= 8 shares its canonical 8-day cache with the other scanners. */
const CANDLE_DAYS = 5;
/** While the market is open, candles older than this behind the clock are a stale read: no record entry is written. */
const RECORD_STALE_CANDLES = 2;

export interface ScanContext {
  marketOpen: boolean;
  /** Board ranks from the same bridge snapshot; null when the boards could not be computed. */
  ranks: BoardRanks | null;
  /**
   * Headline indices in this pass. Their structure is stored for the market
   * brief and the chart, but they get no evidence record: records are what
   * the boards and the zone paper agent read, and both cover stocks only.
   */
  contextOnly?: ReadonlySet<string>;
}

/** A scan result may write evidence-record entries only when its candles are current. */
export function freshForRecords(lastClosedAt: number, now: number, marketOpen: boolean): boolean {
  return !marketOpen || lastClosedAt >= lastClosedBucket(now) - RECORD_STALE_CANDLES * CANDLE_MS;
}

/** Open time of the newest candle that has closed (and settled) at `now`. */
export function lastClosedBucket(now: number): number {
  return Math.floor((now - SETTLE_MS) / CANDLE_MS) * CANDLE_MS - CANDLE_MS;
}

/**
 * The bridge answers 200 with no candles and `fault: 'auth'` (and
 * `needsOperator`) when the Dhan access token has expired or been rejected.
 * That is not "this symbol has no data": it is every symbol, until someone
 * runs `npm run dhan:login`. Token expiry itself is watched by
 * DhanCredentialMonitorService; the scan only needs to recognise it.
 */
export function isCredentialFault(body: unknown): boolean {
  const b = body as { fault?: unknown; needsOperator?: unknown } | null;
  return !!b && typeof b === 'object' && (b.fault === 'auth' || b.needsOperator === true);
}

/** Parse the bridge's `/candles` body; anything malformed is dropped, never repaired. */
export function parseCandles(body: unknown): Candle[] {
  const rows = (body as { candles?: unknown })?.candles;
  if (!Array.isArray(rows)) return [];
  const out: Candle[] = [];
  for (const r of rows.slice(0, 5000)) {
    if (!r || typeof r !== 'object') continue;
    const x = r as Record<string, unknown>;
    const c = { t: Number(x.timestamp), o: Number(x.open), h: Number(x.high), l: Number(x.low), c: Number(x.close), v: Number(x.volume ?? 0) };
    if ([c.t, c.o, c.h, c.l, c.c].every(Number.isFinite)) out.push(c);
  }
  return out;
}

/**
 * Milestone 3: every closed 5-minute candle, run the structure engine over the
 * whole F&O universe and store what it found (owner decision 2026-12-20).
 *
 * - Leader-elected (`isLeader`), so a second API replica never scans twice.
 * - Market hours: one pass per newly closed candle. Market closed: one pass
 *   after boot, so the boards show the last session's structure, then idle.
 * - Writes: `StructureSnapshot` (latest evidence per symbol, upsert) and
 *   `StructureZone` (insert-only edges; status, touches and brokenAt update).
 *   A zone is never repainted.
 * - A symbol the bridge cannot serve is stored as unavailable with a reason
 *   code, never estimated.
 * - Milestone 4: after a fresh read, appends evidence-record entries where a
 *   side's state or a check result changed. A stale or unreadable read writes
 *   no entry, so the record's state stays as it was.
 */
@Injectable()
export class StructureScanService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StructureScanService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  /** Per-process and safe to lose: a new leader simply scans once more. */
  private lastBucket: number | null = null;
  private scannedWhileClosed = false;
  /** The last pass stopped on an expired or rejected Dhan token; retried every tick until it reads again. */
  private waitingForLogin = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
    private readonly market: MarketIntelService,
    private readonly records: EvidenceRecordService,
  ) {}

  onModuleInit(): void {
    if (!structureScanEnabled()) return;
    this.leader.register(STRUCTURE_SCAN_JOB);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
    this.logger.log('structure scan on (WORKSTATION_STRUCTURE_SCAN=on)');
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now: number = Date.now()): Promise<void> {
    if (this.running || !this.leader.isLeader(STRUCTURE_SCAN_JOB)) return;
    this.running = true;
    try {
      const feed = await this.market.feed();
      const open = feed.marketOpen === true;
      const bucket = lastClosedBucket(now);
      if (open) {
        this.scannedWhileClosed = false;
        if (this.lastBucket === bucket) return;
      } else if (this.scannedWhileClosed) {
        return;
      }
      // Headline indices first (a handful, market context for the brief), then the F&O stocks.
      const indices = structureIndexUniverse(feed);
      const symbols = [...indices, ...structureUniverse(feed).filter((s) => !indices.includes(s))];
      const intel = computeMarketIntel(feed, new Date(now), istDayKey(new Date(now)));
      const done = await this.scan(symbols, now, { marketOpen: open, ranks: boardRanks(intel), contextOnly: new Set(indices) });
      if (done.credentialFault) {
        // Not marked done: the next tick (30 s) probes again, so the scan
        // resumes by itself once the token is renewed. The stored evidence is
        // left as it was, and shows as stale, rather than overwritten.
        if (!this.waitingForLogin) {
          this.logger.warn('structure scan paused: the bridge reports a Dhan credential fault. Waiting for `npm run dhan:login`; retrying every 30 s.');
        }
        this.waitingForLogin = true;
        return;
      }
      if (this.waitingForLogin) this.logger.log('structure scan resumed: the bridge serves candles again.');
      this.waitingForLogin = false;
      this.lastBucket = bucket;
      if (!open) this.scannedWhileClosed = true;
      this.logger.log(`structure scan: ${done.ok}/${symbols.length} symbols read, ${done.unavailable} unavailable`);
    } catch (err) {
      this.logger.warn(`structure scan skipped: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Scan `symbols`; returns counts. Exposed for tests. */
  async scan(
    symbols: string[],
    now: number,
    ctx: ScanContext = { marketOpen: false, ranks: null },
  ): Promise<{ ok: number; unavailable: number; credentialFault: boolean }> {
    let ok = 0;
    let unavailable = 0;
    let next = 0;
    let credentialFault = false;
    const worker = async () => {
      // A credential fault stops the pass: the token is account-wide, so the
      // remaining symbols would fail the same way (and cost bridge calls).
      while (next < symbols.length && !credentialFault) {
        const symbol = symbols[next++];
        const r = await this.scanOne(symbol, now, ctx);
        if (r === 'ok') ok += 1;
        else if (r === 'credential') credentialFault = true;
        else unavailable += 1;
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, symbols.length) }, worker));
    return { ok, unavailable, credentialFault };
  }

  /**
   * One symbol's 5-minute candles from the live-feed bridge (env-configured
   * host; the symbol is URL-encoded). Null when unreachable or malformed,
   * 'credential' on an expired Dhan token. Public for the admin chart view
   * (M5 phase 2), which reads the same candles the scan reads.
   */
  async fetchCandles(symbol: string): Promise<Candle[] | 'credential' | null> {
    const url = `${this.market.bridgeBase()}/candles?symbol=${encodeURIComponent(symbol)}&interval=5m&days=${CANDLE_DAYS}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(CANDLE_TIMEOUT_MS) });
      if (!res.ok) return null;
      const body = await res.json();
      if (isCredentialFault(body)) return 'credential';
      return parseCandles(body);
    } catch {
      return null;
    }
  }

  private async scanOne(symbol: string, now: number, ctx: ScanContext): Promise<'ok' | 'unavailable' | 'credential'> {
    const candles = await this.fetchCandles(symbol);
    const scannedAt = new Date(now);
    // Nothing is written: the last good evidence stays and ages into "stale".
    if (candles === 'credential') return 'credential';
    if (candles === null) {
      await this.writeSnapshot(symbol, null, scannedAt, { unavailable: 'candles_unreachable' });
      return 'unavailable';
    }
    const out = analyseStructure(candles, now);
    if (!out.ok) {
      await this.writeSnapshot(symbol, null, scannedAt, { unavailable: out.reason });
      return 'unavailable';
    }
    const r = out.result;
    await this.writeZones(symbol, r.zones.slice(0, ZONES_PER_SYMBOL));
    await this.writeSnapshot(symbol, new Date(r.lastClosedAt), scannedAt, {
      closedCandles: r.closedCandles,
      vwap: r.vwap,
      bull: r.bull,
      bear: r.bear,
      // Milestone 5: chart markers, times and kinds only.
      events: r.events,
    });
    if (!ctx.contextOnly?.has(symbol) && freshForRecords(r.lastClosedAt, now, ctx.marketOpen)) {
      try {
        await this.records.writeForScan(symbol, r, ctx.ranks, now);
      } catch (err) {
        // A database without the M4 migration still scans; the record simply is not written.
        this.records.warn(symbol, err);
      }
    }
    return 'ok';
  }

  private async writeSnapshot(symbol: string, lastClosedAt: Date | null, scannedAt: Date, evidence: Record<string, unknown>) {
    const data = { ruleVersion: STRUCTURE_RULES_VERSION, lastClosedAt, scannedAt, evidence: evidence as Prisma.InputJsonValue };
    await this.prisma.structureSnapshot.upsert({ where: { symbol }, create: { symbol, ...data }, update: data });
  }

  /** Insert new zones as first seen (edges never change); move only status, touches and brokenAt. */
  private async writeZones(symbol: string, zones: Zone[]) {
    if (zones.length === 0) return;
    await this.prisma.structureZone.createMany({
      data: zones.map((z) => ({
        symbol,
        timeframe: '5m',
        kind: z.kind,
        top: new Prisma.Decimal(z.top.toFixed(4)),
        bottom: new Prisma.Decimal(z.bottom.toFixed(4)),
        formedAt: new Date(z.formedAt),
        ruleVersion: STRUCTURE_RULES_VERSION,
        status: z.status,
        touches: z.touches,
        brokenAt: z.brokenAt === null ? null : new Date(z.brokenAt),
      })),
      skipDuplicates: true,
    });
    // One read, then an update only where the lifecycle actually moved (no query per zone per scan).
    const stored = await this.prisma.structureZone.findMany({
      where: { symbol, timeframe: '5m', ruleVersion: STRUCTURE_RULES_VERSION, status: { not: 'broken' }, formedAt: { in: zones.map((z) => new Date(z.formedAt)) } },
      select: { id: true, kind: true, formedAt: true, status: true, touches: true },
    });
    for (const row of stored) {
      const z = zones.find((x) => x.kind === row.kind && x.formedAt === row.formedAt.getTime());
      if (!z || (z.status === row.status && z.touches === row.touches)) continue;
      await this.prisma.structureZone.update({
        where: { id: row.id },
        data: { status: z.status, touches: z.touches, brokenAt: z.brokenAt === null ? null : new Date(z.brokenAt) },
      });
    }
  }
}
