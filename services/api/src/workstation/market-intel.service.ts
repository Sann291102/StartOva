import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { istDayKey } from '../sim/ist-time.util';
import { MARKET_RULES_VERSION, computeMarketIntel, structureIndexUniverse, type FeedSnapshot, type MarketIntel, type MarketIntelOptions } from './market-intel';
import type { MarketMark } from './live-events';
import { attachStructure, indexStructures, structureScanEnabled, type SnapshotRow } from './structure-view';

/** How long one bridge snapshot is reused. Per process and safe to lose: it only saves bridge round trips. */
const SNAPSHOT_TTL_MS = 3_000;
/** The bridge answers from memory in milliseconds; this only stops a hung bridge from hanging the request. */
const BRIDGE_TIMEOUT_MS = 5_000;
/**
 * When one bridge call fails, the last good snapshot is served for this long
 * instead of blanking the boards. It is a real snapshot with its own tick
 * times, so the screen still says when it was last updated, and the stale rule
 * (no tick while the market is open) still applies. Past this, "unavailable".
 */
export const SNAPSHOT_GRACE_MS = 30_000;

/**
 * Whether derived market intelligence may be shown at all.
 *
 * Blueprint decision D14 and risk R02: until data-display rights are confirmed
 * (gate G2), nothing built on Dhan or NSE data is switched on for paying
 * customers. `WORKSTATION_MARKET_DISPLAY=on|off` decides; when it is unset the
 * display is on outside production and off in production.
 */
export function marketDisplayEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.WORKSTATION_MARKET_DISPLAY ?? '').trim().toLowerCase();
  if (v === 'on' || v === 'true') return true;
  if (v === 'off' || v === 'false') return false;
  return env.NODE_ENV !== 'production';
}

/**
 * Reads one snapshot of the live-feed bridge (the same `/quotes` the dashboard,
 * the ticker and the paper OMS read) and turns it into breadth, sector strength
 * and the two strength boards. Market-wide and identical for every caller:
 * nothing here is user data.
 */
@Injectable()
export class MarketIntelService {
  private readonly logger = new Logger(MarketIntelService.name);
  private cache: { at: number; snapshot: FeedSnapshot; fingerprint: string } | null = null;
  private inflight: Promise<FeedSnapshot> | null = null;
  /** Whether this replica's newest bridge call failed (the cache, if any, is then stale). */
  private lastCallFailed = false;

  constructor(private readonly prisma: PrismaService) {}

  private bridgeUrl(): string {
    return (process.env.DHAN_LIVE_URL || 'http://localhost:4600').replace(/\/$/, '');
  }

  /** One cached bridge snapshot, for the structure scan's universe. Throws when the bridge is down. */
  async feed(): Promise<FeedSnapshot> {
    return this.readBridge();
  }

  /**
   * This replica's feed state for the live stream: `live` when its newest
   * bridge call succeeded, `stale` while it serves the last good snapshot
   * inside the grace, `unavailable` past it. Never a market value.
   */
  async feedMark(): Promise<MarketMark> {
    try {
      await this.readBridge();
    } catch {
      return { state: 'unavailable', asOf: this.cache ? new Date(this.cache.at).toISOString() : null, fingerprint: null };
    }
    const c = this.cache;
    if (!c) return { state: 'unavailable', asOf: null, fingerprint: null };
    return { state: this.lastCallFailed ? 'stale' : 'live', asOf: new Date(c.at).toISOString(), fingerprint: c.fingerprint };
  }

  /** The bridge base URL (env `DHAN_LIVE_URL`, never user input). */
  bridgeBase(): string {
    return this.bridgeUrl();
  }

  private async readBridge(): Promise<FeedSnapshot> {
    if (this.cache && Date.now() - this.cache.at < SNAPSHOT_TTL_MS) return this.cache.snapshot;
    // One bridge call however many screens poll at once.
    if (!this.inflight) {
      this.inflight = (async () => {
        try {
          const res = await fetch(`${this.bridgeUrl()}/quotes`, { signal: AbortSignal.timeout(BRIDGE_TIMEOUT_MS) });
          if (!res.ok) throw new Error(`bridge /quotes returned ${res.status}`);
          const body = (await res.json()) as unknown;
          if (!body || typeof body !== 'object') throw new Error('bridge /quotes returned a non-object');
          const snapshot = body as FeedSnapshot;
          // Identifies what the market intelligence is computed from (not the
          // commodities, which it does not read), so the live stream says
          // "changed" only when the boards could change.
          const fingerprint = createHash('sha1')
            .update(JSON.stringify([snapshot.marketOpen ?? null, snapshot.indices ?? null, snapshot.sectors ?? null, snapshot.stocks ?? null]))
            .digest('hex')
            .slice(0, 16);
          this.cache = { at: Date.now(), snapshot, fingerprint };
          this.lastCallFailed = false;
          return snapshot;
        } catch (err) {
          this.lastCallFailed = true;
          // A bridge that stalls for a few seconds should not blank every screen.
          if (this.cache && Date.now() - this.cache.at < SNAPSHOT_GRACE_MS) {
            this.logger.warn(`live-feed bridge call failed (${(err as Error).message}); serving the snapshot from ${Math.round((Date.now() - this.cache.at) / 1000)} s ago`);
            return this.cache.snapshot;
          }
          throw err;
        } finally {
          this.inflight = null;
        }
      })();
    }
    return this.inflight;
  }

  /** Breadth and the boards without the structure join (milestone 4 market context). Same gate. */
  async intel(now: Date = new Date()): Promise<MarketIntel> {
    return (await this.compute(now)).intel;
  }

  /** The intelligence and the snapshot it came from. `feed` is null unless `intel` is ok or unranked. */
  async compute(now: Date, opts: MarketIntelOptions = {}): Promise<{ intel: MarketIntel; feed: FeedSnapshot | null }> {
    if (!marketDisplayEnabled()) {
      return { intel: { status: 'disabled', reason: 'display_not_permitted', rulesVersion: MARKET_RULES_VERSION }, feed: null };
    }
    let feed: FeedSnapshot;
    try {
      feed = await this.readBridge();
    } catch (err) {
      // Logged here, never returned: the browser gets a reason code only.
      this.logger.warn(`market intel: live-feed bridge unreachable (${(err as Error).message})`);
      return { intel: { status: 'unavailable', reason: 'feed_unreachable', snapshotAt: now.toISOString(), rulesVersion: MARKET_RULES_VERSION }, feed: null };
    }
    return { intel: computeMarketIntel(feed, now, istDayKey(now), opts), feed };
  }

  async snapshot(now: Date = new Date(), rowOpts: MarketIntelOptions = {}): Promise<MarketIntel> {
    const { intel, feed } = await this.compute(now, rowOpts);
    if (intel.status !== 'ok' || !feed) return intel;
    // Milestone 3: structure evidence for the board rows (<= 50 symbols, or the whole ranked universe with `allRows`), plus
    // the headline indices for the market brief (<= 6), in one query.
    const indices = structureIndexUniverse(feed);
    const symbols = [...intel.boards.bull.rows, ...intel.boards.bear.rows].map((r) => r.symbol).concat(indices);
    let snaps: SnapshotRow[] = [];
    try {
      snaps = await this.prisma.structureSnapshot.findMany({
        where: { symbol: { in: symbols } },
        select: { symbol: true, ruleVersion: true, lastClosedAt: true, scannedAt: true, evidence: true },
      });
    } catch (err) {
      // A database without the zone-store migration still serves the boards.
      this.logger.warn(`market intel: structure store unreadable (${(err as Error).message.split('\n')[0]})`);
    }
    const opts = { enabled: structureScanEnabled(), marketOpen: feed.marketOpen === true, now: now.getTime() };
    return { ...attachStructure(intel, snaps, opts), indexStructure: indexStructures(indices, snaps, opts) };
  }
}
