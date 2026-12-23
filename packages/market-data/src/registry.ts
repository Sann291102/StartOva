import type { MarketDataProvider } from '@startova/types';
import { MarketFeed } from './contracts/feed';
import { BridgeQuoteFeed } from './providers/bridge/bridge-quote.feed';
import { DhanMarketFeed, WebSocketFactory } from './providers/dhan/dhan.feed';
import { SimulatedMarketFeed } from './providers/simulated/simulated.feed';
import { AnchorResolver, SimulatedMarketDataProvider } from './providers/simulated/simulated.provider';

/**
 * Selects the active provider and feed from configuration.
 *
 * This is the seam the whole phase exists to create: moving from the simulator
 * to Dhan is `MARKET_DATA_FEED=dhan` plus credentials, not a code change
 * (Phase 1 objective 5).
 *
 * The simulator is the default and stays permanently available — it is the
 * development and CI source, and the fallback when a live feed cannot start.
 */

export type ProviderName = 'simulated' | 'dhan';
/**
 * `bridge` reads the live-feed bridge instead of opening a Dhan socket, so the
 * bridge stays the single owner of the account's Dhan connection (Task 5D).
 * It is the recommended way to persist live quotes; `dhan` (a second, direct
 * socket with a boot-time token) is kept for compatibility and warns.
 */
export type FeedName = ProviderName | 'bridge';

export interface MarketDataConfig {
  provider: ProviderName;
  feed: FeedName;
  simulated?: { intervalMs?: number; emitWhenClosed?: boolean };
  dhan?: { accessToken?: string; clientId?: string; url?: string };
  bridge?: { url?: string; pollMs?: number; maxQuoteAgeMs?: number };
}

export interface RegistryDependencies {
  resolveAnchor?: AnchorResolver;
  /** Required only when the Dhan feed is selected. */
  webSocketFactory?: WebSocketFactory;
}

/**
 * Read configuration from the environment.
 *
 * Defaults to the simulator on purpose: an operator must opt in to a live feed,
 * and a missing/typo'd env var can never silently start billing against a real
 * data subscription or produce data labelled as live when it is not.
 *
 * In production there is no simulator. A server whose feed was forgotten or
 * mistyped stops here instead of writing invented quotes for real customers.
 */
export function loadMarketDataConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MarketDataConfig {
  const feed = normaliseFeed(env.MARKET_DATA_FEED) ?? 'simulated';
  if (env.NODE_ENV === 'production' && feed === 'simulated') {
    throw new Error(
      `MARKET_DATA_FEED is ${env.MARKET_DATA_FEED ? `"${env.MARKET_DATA_FEED}"` : 'not set'}, and a production server must not write simulated prices. Set MARKET_DATA_FEED=bridge.`,
    );
  }
  // The bridge feed is push-only; the pull provider stays on its own setting.
  const provider = normaliseName(env.MARKET_DATA_PROVIDER) ?? (feed === 'bridge' ? 'simulated' : feed);
  return {
    provider,
    feed,
    simulated: {
      intervalMs: toInt(env.MARKET_DATA_SIM_INTERVAL_MS) ?? 2000,
      emitWhenClosed: env.MARKET_DATA_SIM_EMIT_WHEN_CLOSED === 'true',
    },
    dhan: {
      accessToken: env.DHAN_ACCESS_TOKEN,
      clientId: env.DHAN_CLIENT_ID,
      url: env.DHAN_FEED_URL,
    },
    bridge: {
      url: env.MARKET_DATA_BRIDGE_URL || env.DHAN_LIVE_URL || 'http://127.0.0.1:4600',
      pollMs: toInt(env.MARKET_DATA_BRIDGE_POLL_MS),
      maxQuoteAgeMs: toInt(env.MARKET_DATA_BRIDGE_MAX_AGE_MS),
    },
  };
}

export function createMarketDataProvider(config: MarketDataConfig, deps: RegistryDependencies = {}): MarketDataProvider {
  switch (config.provider) {
    case 'dhan':
      // The pull-side Dhan provider (historical candles, option chain) is
      // Phase 3/5 work. Falling back silently to simulation would mislabel
      // simulated data as live, so this fails loudly instead.
      throw new Error(
        'MARKET_DATA_PROVIDER=dhan is not implemented yet — the Dhan REST provider arrives with historical backfill ' +
          '(DHAN-MARKET-DATA-INTEGRATION.md Phase 3). Use MARKET_DATA_PROVIDER=simulated.',
      );
    case 'simulated':
    default:
      return new SimulatedMarketDataProvider(deps.resolveAnchor);
  }
}

export function createMarketFeed(config: MarketDataConfig, deps: RegistryDependencies = {}): MarketFeed {
  if (config.feed === 'bridge') {
    return new BridgeQuoteFeed({
      baseUrl: config.bridge?.url ?? 'http://127.0.0.1:4600',
      pollMs: config.bridge?.pollMs,
      maxQuoteAgeMs: config.bridge?.maxQuoteAgeMs,
    });
  }
  if (config.feed === 'dhan') {
    const { accessToken, clientId, url } = config.dhan ?? {};
    if (!accessToken || !clientId) {
      throw new Error('MARKET_DATA_FEED=dhan requires DHAN_ACCESS_TOKEN and DHAN_CLIENT_ID.');
    }
    if (!deps.webSocketFactory) {
      throw new Error('MARKET_DATA_FEED=dhan requires a webSocketFactory dependency.');
    }
    return new DhanMarketFeed({ accessToken, clientId, url, webSocketFactory: deps.webSocketFactory });
  }
  return new SimulatedMarketFeed({
    intervalMs: config.simulated?.intervalMs,
    emitWhenClosed: config.simulated?.emitWhenClosed,
    resolveAnchor: deps.resolveAnchor,
  });
}

function normaliseFeed(value: string | undefined): FeedName | null {
  if (value?.trim().toLowerCase() === 'bridge') return 'bridge';
  return normaliseName(value);
}

function normaliseName(value: string | undefined): ProviderName | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  return v === 'dhan' || v === 'simulated' ? v : null;
}

function toInt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
