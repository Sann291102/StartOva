import { describe, expect, it } from 'vitest';
import { arrived } from './arrival';

const look = (over: object = {}) => ({ symbol: 'EXIDEIND', ltp: 409.75, live: true, ...over });

describe('a new price has come in', () => {
  it('when the price of the same stock changed while the market is live', () => expect(arrived(look(), look({ ltp: 409.8 }))).toBe(true));
  it.each([
    ['the first look', null, look()],
    ['the same price again', look(), look()],
    ['another stock', look(), look({ symbol: 'YESBANK', ltp: 19.69 })],
    ['no stock is lit', look(), look({ symbol: null, ltp: null })],
    ['the market is closed, or the feed is late', look(), look({ ltp: 410, live: false })],
    ['the feed has only just come back', look({ live: false }), look({ ltp: 410 })],
    ['no price before', look({ ltp: null }), look()],
  ])('not: %s', (_why, before, now) => expect(arrived(before, now)).toBe(false));
});
