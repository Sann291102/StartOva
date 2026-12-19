import { Injectable, Logger } from '@nestjs/common';
import { istDayKey } from '../sim/ist-time.util';
import { MARKET_RULES_VERSION, computeMarketIntel, type FeedSnapshot, type MarketIntel } from './market-intel';

/** How long one bridge snapshot is reused. Per process and safe to lose: it only saves bridge round trips. */
const SNAPSHOT_TTL_MS = 3_000;
/** The bridge answers from memory in milliseconds; this only stops a hung bridge from hanging the request. */
const BRIDGE_TIMEOUT_MS = 5_000;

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
  private cache: { at: number; snapshot: FeedSnapshot } | null = null;
  private inflight: Promise<FeedSnapshot> | null = null;

  private bridgeUrl(): string {
    return (process.env.DHAN_LIVE_URL || 'http://localhost:4600').replace(/\/$/, '');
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
          this.cache = { at: Date.now(), snapshot };
          return snapshot;
        } finally {
          this.inflight = null;
        }
      })();
    }
    return this.inflight;
  }

  async snapshot(now: Date = new Date()): Promise<MarketIntel> {
    if (!marketDisplayEnabled()) {
      return { status: 'disabled', reason: 'display_not_permitted', rulesVersion: MARKET_RULES_VERSION };
    }
    let feed: FeedSnapshot;
    try {
      feed = await this.readBridge();
    } catch (err) {
      // Logged here, never returned: the browser gets a reason code only.
      this.logger.warn(`market intel: live-feed bridge unreachable (${(err as Error).message})`);
      return { status: 'unavailable', reason: 'feed_unreachable', snapshotAt: now.toISOString(), rulesVersion: MARKET_RULES_VERSION };
    }
    return computeMarketIntel(feed, now, istDayKey(now));
  }
}
