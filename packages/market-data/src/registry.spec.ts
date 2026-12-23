import { describe, expect, it } from 'vitest';
import { loadMarketDataConfigFromEnv } from './registry';

describe('the feed in production', () => {
  it('refuses invented prices, whether chosen, forgotten or mistyped', () => {
    for (const feed of ['simulated', undefined, 'brigde']) {
      expect(() => loadMarketDataConfigFromEnv({ NODE_ENV: 'production', MARKET_DATA_FEED: feed })).toThrow(/MARKET_DATA_FEED/);
    }
  });

  it('accepts a real feed', () => {
    expect(loadMarketDataConfigFromEnv({ NODE_ENV: 'production', MARKET_DATA_FEED: 'bridge' }).feed).toBe('bridge');
  });

  it('keeps the simulator as the default everywhere else', () => {
    expect(loadMarketDataConfigFromEnv({}).feed).toBe('simulated');
  });
});
