import { describe, expect, it } from 'vitest';
import { isValidPrice } from '@startova/market-data';
import { marketDataHealthStatus } from './health-status';

describe('marketDataHealthStatus', () => {
  it('names a maintenance window disabled, not degraded', () => {
    expect(marketDataHealthStatus(false, 'connected')).toBe('disabled');
  });

  it('is ok only when the feed is connected', () => {
    expect(marketDataHealthStatus(true, 'connected')).toBe('ok');
  });

  it('is degraded when the process is up and the feed is not', () => {
    expect(marketDataHealthStatus(true, 'idle')).toBe('degraded');
    expect(marketDataHealthStatus(true, 'reconnecting')).toBe('degraded');
  });
});

describe('isValidPrice — a zero on the wire is not a quote', () => {
  it('accepts a finite price above zero', () => {
    expect(isValidPrice(101.25)).toBe(true);
  });

  it('rejects zero, negative, NaN and missing values', () => {
    expect(isValidPrice(0)).toBe(false);
    expect(isValidPrice(-1)).toBe(false);
    expect(isValidPrice(Number.NaN)).toBe(false);
    expect(isValidPrice(null)).toBe(false);
  });
});
