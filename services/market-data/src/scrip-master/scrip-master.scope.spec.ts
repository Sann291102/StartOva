import { describe, expect, it } from 'vitest';
import { DEFAULT_SEGMENTS, DEFAULT_SERIES } from './scrip-master.service';

describe('scrip master import scope', () => {
  it('imports index and NSE cash segments by default', () => {
    expect(DEFAULT_SEGMENTS).toEqual(['IDX_I', 'NSE_EQ']);
  });

  it('keeps the cash series filter that avoids symbol collisions', () => {
    // EQ + BE are shares. SDL, T-bills and funds stay out, or Instrument.symbol
    // uniqueness collapses — see the comment on DEFAULT_SERIES.
    expect(DEFAULT_SERIES).toEqual(['EQ', 'BE']);
  });
});
