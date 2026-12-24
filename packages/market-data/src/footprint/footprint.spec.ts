import { describe, expect, it } from 'vitest';
import { FootprintSplitter, addTrade, inSession, mergeBars, mergeTimeframe, sessionStart, type FootprintBar, type FootprintTick } from './footprint';

/** 24 December 2026 is a Thursday. */
const at = (hms: string, day = '2026-12-24') => Date.parse(`${day}T${hms}+05:30`);
const tick = (hms: string, price: number, dayVolume: number, bid?: number, ask?: number, key = 'NSE:TEST'): FootprintTick => ({ key, price, dayVolume, bid, ask, tradedAt: at(hms) });
const sum = (bars: FootprintBar[]) => bars.reduce((n, b) => n + b.levels.reduce((m, l) => m + l.buyVolume + l.sellVolume, 0), 0);

describe('which side a trade was on', () => {
  it('only sets the starting point with the first packet', () => {
    const s = new FootprintSplitter();
    expect(s.push(tick('10:00:00', 100, 5000, 99.95, 100.05))).toBeNull();
  });

  it('is a buy at or above the previous ask, a sell at or below the previous bid', () => {
    const s = new FootprintSplitter();
    s.push(tick('10:00:00', 100, 5000, 99.95, 100.05));
    expect(s.push(tick('10:00:01', 100.05, 5100, 100, 100.1))).toMatchObject({ buyVolume: 100, sellVolume: 0, price: 100.05 });
    // 100.05 is above this packet's own bid; the previous packet's quote decides.
    expect(s.push(tick('10:00:02', 100, 5130, 99.9, 100))).toMatchObject({ buyVolume: 0, sellVolume: 30 });
    expect(s.push(tick('10:00:03', 100.2, 5131, 100.1, 100.2))).toMatchObject({ buyVolume: 1 });
    expect(s.push(tick('10:00:04', 99, 5133, 98.9, 99.1))).toMatchObject({ sellVolume: 2 });
  });

  it('follows the last price change between bid and ask', () => {
    const s = new FootprintSplitter();
    s.push(tick('10:00:00', 100, 1000, 99, 101));
    expect(s.push(tick('10:00:01', 100.5, 1010, 99, 101))).toMatchObject({ buyVolume: 10 });
    // Same price: the last change was up.
    expect(s.push(tick('10:00:02', 100.5, 1020, 99, 101))).toMatchObject({ buyVolume: 10 });
    expect(s.push(tick('10:00:03', 100.25, 1030, 99, 101))).toMatchObject({ sellVolume: 10 });
    expect(s.push(tick('10:00:04', 100.25, 1040, 99, 101))).toMatchObject({ sellVolume: 10 });
  });

  it('before any price change, takes the nearer side of the quote', () => {
    const s = new FootprintSplitter();
    s.push(tick('10:00:00', 100.8, 1000, 100, 101));
    expect(s.push(tick('10:00:01', 100.8, 1010, 100, 101))).toMatchObject({ buyVolume: 10 });
    const t = new FootprintSplitter();
    t.push(tick('10:00:00', 100.2, 1000, 100, 101));
    expect(t.push(tick('10:00:01', 100.2, 1010, 100, 101))).toMatchObject({ sellVolume: 10 });
  });

  it('works at a price band, where one side of the book is empty', () => {
    const s = new FootprintSplitter();
    s.push(tick('10:00:00', 110, 1000, 110, undefined));
    expect(s.push(tick('10:00:01', 110, 1010, 110, undefined))).toMatchObject({ sellVolume: 10 });
  });

  it('counts nothing when the day volume did not move, but remembers the new quote and price', () => {
    const s = new FootprintSplitter();
    s.push(tick('10:00:00', 100, 1000, 99.9, 100.1));
    expect(s.push(tick('10:00:01', 100, 1000, 99.8, 100))).toBeNull();
    expect(s.push(tick('10:00:02', 100, 1005, 99.8, 100))).toMatchObject({ buyVolume: 5 });
  });

  it('takes a day volume that went backwards as a new starting point', () => {
    const s = new FootprintSplitter();
    s.push(tick('10:00:00', 100, 1000, 99.9, 100.1));
    expect(s.push(tick('10:00:01', 100, 400, 99.9, 100.1))).toBeNull();
    expect(s.push(tick('10:00:02', 100.1, 450, 99.9, 100.1))).toMatchObject({ buyVolume: 50 });
  });
});

describe('reconnect', () => {
  it('the first packet after a reconnect only sets the starting point', () => {
    const s = new FootprintSplitter();
    s.push(tick('10:00:00', 100, 1000, 99.9, 100.1));
    s.push(tick('10:00:01', 100.1, 1100, 99.9, 100.1));
    s.reset();
    // 40,000 shares traded while the line was down: they belong to no known price.
    expect(s.push(tick('10:05:00', 104, 41_100, 103.9, 104))).toBeNull();
    expect(s.push(tick('10:05:01', 104, 41_160, 103.9, 104))).toMatchObject({ buyVolume: 60 });
  });
});

describe('the session, 09:15 to 15:30 IST', () => {
  it('knows its first and last second', () => {
    expect(inSession(at('09:14:59'))).toBe(false);
    expect(inSession(at('09:15:00'))).toBe(true);
    expect(inSession(at('15:29:59'))).toBe(true);
    expect(inSession(at('15:30:00'))).toBe(false);
    expect(sessionStart(at('12:34:56'))).toBe(at('09:15:00'));
  });

  it('never puts the opening auction on one price', () => {
    const s = new FootprintSplitter();
    expect(s.push(tick('09:00:05', 100, 0, 99, 101))).toBeNull();
    // The auction match, printed at 09:08.
    expect(s.push(tick('09:08:00', 102, 250_000, 101.9, 102.1))).toBeNull();
    // The auction was seen, so the first continuous trade is known exactly.
    expect(s.push(tick('09:15:00', 102.1, 250_400, 102, 102.1))).toMatchObject({ buyVolume: 400, price: 102.1 });
  });

  it('leaves the auction out also when its packet never arrived', () => {
    const s = new FootprintSplitter();
    // Before the auction Dhan still sends the last trade of yesterday.
    expect(s.push({ ...tick('09:00:05', 100, 0, 99, 101), tradedAt: at('15:29:50', '2026-12-23') })).toBeNull();
    expect(s.push(tick('09:15:01', 102.1, 250_400, 102, 102.1))).toBeNull();
    expect(s.push(tick('09:15:02', 102.1, 250_500, 102, 102.1))).toMatchObject({ buyVolume: 100 });
  });

  it('leaves the auction out also when the packets before it said nothing had traded', () => {
    const s = new FootprintSplitter();
    // No trade yet, so the time is the arrival: today, before the auction.
    s.push(tick('09:01:00', 100, 0, 99, 101));
    expect(s.push(tick('09:15:01', 102.1, 250_400, 102, 102.1))).toBeNull();
    expect(s.push(tick('09:15:02', 102.1, 250_500, 102, 102.1))).toMatchObject({ buyVolume: 100 });
  });

  it('counts nothing after 15:30', () => {
    const s = new FootprintSplitter();
    s.push(tick('15:29:58', 100, 1000, 99.9, 100.1));
    expect(s.push(tick('15:29:59', 100.1, 1010, 99.9, 100.1))).toMatchObject({ buyVolume: 10 });
    expect(s.push(tick('15:30:00', 100.1, 91_010, 99.9, 100.1))).toBeNull();
    expect(s.push(tick('15:40:00', 100, 95_000, 99.9, 100.1))).toBeNull();
  });

  it('starts every day again', () => {
    const s = new FootprintSplitter();
    s.push(tick('15:29:58', 100, 1000, 99.9, 100.1));
    expect(s.push({ ...tick('09:15:03', 105, 300_000, 104, 105), tradedAt: at('09:15:03', '2026-12-28') })).toBeNull();
  });
});

describe('NSE and BSE of the same company', () => {
  it('never mix', () => {
    const s = new FootprintSplitter();
    s.push(tick('10:00:00', 100, 900_000, 99.9, 100.1, 'NSE:TEST'));
    expect(s.push(tick('10:00:00', 100, 4_000, 99.9, 100.1, 'BSE:TEST'))).toBeNull();
    expect(s.push(tick('10:00:01', 100.1, 900_050, 99.9, 100.1, 'NSE:TEST'))).toMatchObject({ key: 'NSE:TEST', buyVolume: 50 });
    expect(s.push(tick('10:00:01', 99.9, 4_007, 99.9, 100.1, 'BSE:TEST'))).toMatchObject({ key: 'BSE:TEST', sellVolume: 7 });
  });
});

describe('minutes and candles', () => {
  const bar = (hms: string, o: number, h: number, l: number, c: number, levels: [number, number, number][]): FootprintBar => ({ time: at(hms), open: o, high: h, low: l, close: c, levels: levels.map(([price, sellVolume, buyVolume]) => ({ price, sellVolume, buyVolume })) });

  it('adds trades to the row of their price, rows from low to high', () => {
    let b = addTrade(null, { key: 'k', time: at('10:00:00'), price: 100.1, buyVolume: 5, sellVolume: 0 });
    b = addTrade(b, { key: 'k', time: at('10:00:00'), price: 100, buyVolume: 0, sellVolume: 7 });
    b = addTrade(b, { key: 'k', time: at('10:00:00'), price: 100.1, buyVolume: 0, sellVolume: 2 });
    expect(b).toEqual(bar('10:00:00', 100.1, 100.1, 100, 100.1, [[100, 7, 0], [100.1, 2, 5]]));
  });

  it('puts a trade in the minute it happened', () => {
    const s = new FootprintSplitter();
    s.push(tick('10:00:00', 100, 1000, 99.9, 100.1));
    expect(s.push(tick('10:00:59', 100.1, 1010, 99.9, 100.1))!.time).toBe(at('10:00:00'));
    expect(s.push(tick('10:01:00', 100.1, 1020, 99.9, 100.1))!.time).toBe(at('10:01:00'));
  });

  it('builds 5 and 15 minute candles from 09:15', () => {
    const minutes = [
      bar('09:15:00', 100, 101, 99, 100.5, [[100, 1, 2]]),
      bar('09:19:00', 100.5, 103, 100, 102, [[100, 3, 4], [102, 5, 0]]),
      bar('09:20:00', 102, 102, 98, 98, [[98, 9, 1]]),
      bar('09:30:00', 98, 99, 98, 99, [[99, 0, 8]]),
    ];
    const five = mergeTimeframe(minutes, 5);
    expect(five.map((b) => b.time)).toEqual([at('09:15:00'), at('09:20:00'), at('09:30:00')]);
    expect(five[0]).toEqual(bar('09:15:00', 100, 103, 99, 102, [[100, 4, 6], [102, 5, 0]]));
    const fifteen = mergeTimeframe(minutes, 15);
    expect(fifteen.map((b) => b.time)).toEqual([at('09:15:00'), at('09:30:00')]);
    expect(fifteen[0]).toMatchObject({ open: 100, high: 103, low: 98, close: 98 });
    expect(sum(five)).toBe(sum(minutes));
    expect(sum(fifteen)).toBe(sum(minutes));
    expect(mergeTimeframe(minutes, 1)).toEqual(minutes);
  });

  it('joins what was saved before a restart with what came after it', () => {
    const saved = bar('10:00:00', 100, 101, 99, 99, [[99, 5, 0], [100, 1, 1]]);
    const now = bar('10:00:00', 100, 102, 100, 102, [[100, 2, 2], [102, 0, 4]]);
    expect(mergeBars(saved, now)).toEqual(bar('10:00:00', 100, 102, 99, 102, [[99, 5, 0], [100, 3, 3], [102, 0, 4]]));
  });

  it('adds up to the traded volume of the day', () => {
    const s = new FootprintSplitter();
    let b: FootprintBar | null = null; const bars: FootprintBar[] = [];
    let volume = 10_000, price = 100;
    for (let i = 0; i < 1200; i++) {
      volume += (i * 7919) % 97; price = Math.round((price + ((i * 31) % 5 - 2) * 0.05) * 100) / 100;
      const sec = 9 * 3600 + 15 * 60 + i; const hms = [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60].map((n) => String(n).padStart(2, '0')).join(':');
      const t = s.push(tick(hms, price, volume, price - 0.05, price + 0.05));
      if (!t) continue;
      if (b && b.time !== t.time) { bars.push(b); b = null; }
      b = addTrade(b, t);
    }
    bars.push(b!);
    // Everything after the first packet, whose own volume is unknown.
    expect(sum(bars)).toBe(volume - 10_000);
  });
});
