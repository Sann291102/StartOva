import { candleStart, inSession, sessionStart, type FootprintTick, type FootprintTimeframe } from './footprint';
import type { FootprintCandle, FootprintFeedState, FootprintInstrument, FootprintSource } from './recorder';

/**
 * TEST DATA. Made-up packets in the shape and rhythm of a real feed (about one a
 * second), so the whole path can be seen and tested without a provider or an open
 * market. It has its own clock: it fills one session up to `until`, then goes on in
 * real time from there. Never for production; the script that runs it refuses to.
 */
const STOCKS = [['TESTONE', 'Test data One', 1431], ['TESTTWO', 'Test data Two', 402.5], ['TESTTHREE', 'Test data Three', 3120], ['TESTFOUR', 'Test data Four', 88.4]] as const;
const SECOND = 1000;
/** An index as the test feed has it, with a lot of its own, so that its chart leads to its contracts. */
const INDEX = { name: 'NIFTY', price: 10_100, step: 50, lot: 65, strikes: 4 };
const ISO = (ms: number) => new Date(ms + 330 * 60 * SECOND).toISOString().slice(0, 10);

interface Walk { lot: number; interest: number; price: number; volume: number; lean: number; counted: number; size: number; tick: number; bars: Map<number, FootprintCandle>; seed: number }

export interface DemoOptions {
  /** The moment the demo starts from, inside a session, epoch ms. */
  until: number;
  /** What the connection says. The packets stop unless it is `connected`. */
  state?: FootprintFeedState;
  /** The exchange is shut: the clock stands after the close. */
  closed?: boolean;
  /** Stocks that never trade, to see an empty chart. */
  silent?: readonly string[];
  /** Futures and options too: an index, and one stock with a future. */
  contracts?: boolean;
}

/** Test contracts of the four next Thursdays, as the test feed has them, and what each is worth at the start. */
function contracts(day: number): Array<{ instrument: FootprintInstrument; worth: number }> {
  const thursday = day + ((4 - new Date(ISO(day)).getUTCDay() + 7) % 7 || 7) * 86_400_000;
  const expiries = [0, 1, 2, 4].map((w) => ISO(thursday + w * 7 * 86_400_000));
  const out: Array<{ instrument: FootprintInstrument; worth: number }> = [];
  const add = (underlying: string, rest: string, worth: number, more: Partial<FootprintInstrument>) => {
    const symbol = `${underlying}-${rest}`;
    out.push({ worth, instrument: { key: `NSE_FNO:${symbol}`, exchange: 'NSE_FNO', symbol, name: `Test data ${underlying} ${rest.replaceAll('-', ' ')}`, tickSize: 0.05, underlying, lotSize: INDEX.lot, ...more } });
  };
  const month = expiries[3]!;
  add(INDEX.name, 'TEST-FUT', INDEX.price + 20, { instrumentType: 'INDEX_FUT', expiry: month });
  add('TESTONE', 'TEST-FUT', 1434, { instrumentType: 'STOCK_FUT', expiry: month });
  for (const [week, expiry] of expiries.slice(0, 3).entries()) {
    for (let i = -INDEX.strikes; i <= INDEX.strikes; i += 1) {
      const strike = INDEX.price + i * INDEX.step;
      for (const optionType of ['CE', 'PE'] as const) {
        const inside = Math.max(0, (optionType === 'CE' ? 1 : -1) * (INDEX.price - strike));
        add(INDEX.name, `${expiry.replaceAll('-', '')}-${strike}-${optionType}`, inside + (60 + week * 25) / (1 + Math.abs(i) * 0.5), { instrumentType: 'OPTIDX', expiry, strike, optionType });
      }
    }
  }
  return out;
}

export class DemoFootprint implements FootprintSource {
  readonly name = 'demo';
  readonly testData = true;
  readonly instruments: readonly FootprintInstrument[];
  private readonly walks = new Map<string, Walk>();
  private readonly startedAt = Date.now();
  private clock: number;

  constructor(private readonly options: DemoOptions) {
    const shares: FootprintInstrument[] = STOCKS.flatMap(([symbol, name], i) => (['NSE', 'BSE'] as const).map((exchange) => ({ key: `${exchange}:${symbol}`, exchange, symbol, name, tickSize: exchange === 'NSE' && i % 2 === 0 ? 0.1 : 0.05, instrumentType: 'EQUITY' as const })));
    const fno = options.contracts ? contracts(sessionStart(options.until)) : [];
    this.instruments = [...shares, ...fno.map((c) => c.instrument)];
    this.instruments.forEach((ins, i) => {
      const base = fno.find((c) => c.instrument.key === ins.key)?.worth ?? STOCKS.find(([s]) => s === ins.symbol)![2];
      this.walks.set(ins.key, { lot: ins.lotSize ?? 1, interest: (ins.lotSize ?? 0) * (4_000 + i * 137), price: Math.round(base / ins.tickSize), volume: 0, lean: 0, counted: 0, size: ins.exchange === 'BSE' ? 60 : 900, tick: ins.tickSize, bars: new Map(), seed: 1009 * (i + 1) });
    });
    this.clock = sessionStart(options.until) - 10 * 60 * SECOND;
  }

  now(): number {
    return this.options.until + (Date.now() - this.startedAt);
  }

  marketOpen(): boolean {
    return !this.options.closed && inSession(this.now());
  }

  feed() {
    const state = this.options.state ?? 'connected';
    return { state, since: this.options.until, reason: state === 'auth' ? 'Test data: the token was refused.' : null };
  }

  /** The session so far, in one go. */
  fill(push: (tick: FootprintTick) => void): void {
    this.run(this.options.until, push);
  }

  /** What has "traded" since the last call. */
  step(push: (tick: FootprintTick) => void): void {
    if ((this.options.state ?? 'connected') === 'connected' && this.marketOpen()) this.run(this.now(), push);
  }

  /** The exchange's own count, and the part a recorder can know. */
  volumeOf(key: string): { day: number; counted: number } {
    const w = this.walks.get(key)!;
    return { day: w.volume, counted: w.counted };
  }

  async candles(key: string, timeframe: FootprintTimeframe): Promise<FootprintCandle[]> {
    const own = this.walks.get(key);
    if (!own) return [];
    // Yesterday, before the recording: ordinary candles only.
    const start = sessionStart(this.options.until);
    const before: FootprintCandle[] = [];
    const w = { seed: 4243 + own.seed };
    let price = [...own.bars.values()][0]?.open ?? own.price * own.tick;
    for (let t = previousSession(start) + 374 * 60 * SECOND; t >= previousSession(start); t -= 60 * SECOND) {
      const close = price, open = round(close + (rnd(w) - 0.5) * own.tick * 8, own.tick);
      before.unshift({ time: t, open, close, high: round(Math.max(open, close) + rnd(w) * own.tick * 3, own.tick), low: round(Math.min(open, close) - rnd(w) * own.tick * 3, own.tick), volume: Math.round(own.size * (20 + rnd(w) * 40)) });
      price = open;
    }
    const out: FootprintCandle[] = [];
    for (const m of [...before, ...own.bars.values()]) {
      const time = candleStart(m.time, timeframe), last = out[out.length - 1];
      if (last?.time === time) { last.high = Math.max(last.high, m.high); last.low = Math.min(last.low, m.low); last.close = m.close; last.volume += m.volume; } else out.push({ ...m, time });
    }
    return out;
  }

  private run(to: number, push: (tick: FootprintTick) => void): void {
    for (; this.clock <= to; this.clock += SECOND) {
      for (const [key, w] of this.walks) {
        if (this.options.silent?.includes(key.split(':')[1]!)) continue;
        this.second(key, w, this.clock, push);
      }
    }
  }

  private second(key: string, w: Walk, at: number, push: (tick: FootprintTick) => void): void {
    const open = sessionStart(at);
    if (at < open) {
      // The opening auction of the shares: one large match at 09:08.
      if (w.lot === 1 && at === open - 7 * 60 * SECOND) w.volume = w.size * 260;
      if (w.volume && at % (30 * SECOND) === 0) push({ key, price: price(w), dayVolume: w.volume, bid: price(w, -1), ask: price(w, 1), tradedAt: open - 7 * 60 * SECOND });
      return;
    }
    if (!inSession(at) || rnd(w) > 0.72) return;
    if (rnd(w) < 0.02) w.lean = (rnd(w) - 0.5) * 0.5;
    const up = rnd(w) < 0.5 + w.lean, drawn = 1 + Math.floor(-Math.log(1 - rnd(w)) * w.size * (rnd(w) < 0.03 ? 6 : 1));
    const size = w.lot * Math.max(1, Math.round(drawn / w.lot));
    // The trade takes the standing quote; sometimes that moves the price.
    const move = rnd(w) < 0.3 ? 1 : 0;
    // The price of an option does not go below its smallest step.
    w.price = Math.max(1, w.price + (up ? move : -move));
    if (w.interest) w.interest = Math.max(w.lot, w.interest + w.lot * Math.round((w.seed % 7) - 3));
    w.volume += size;
    w.counted += size;
    const p = price(w);
    const minute = Math.floor(at / (60 * SECOND)) * 60 * SECOND, bar = w.bars.get(minute);
    if (bar) { bar.high = Math.max(bar.high, p); bar.low = Math.min(bar.low, p); bar.close = p; bar.volume += size; } else w.bars.set(minute, { time: minute, open: p, high: p, low: p, close: p, volume: size });
    push({ key, price: p, dayVolume: w.volume, bid: price(w, up ? -1 : 0), ask: price(w, up ? 0 : 1), ...(w.interest ? { openInterest: w.interest } : {}), tradedAt: at });
  }
}

const round = (n: number, step: number) => Math.round(Math.round(n / step) * step * 100) / 100;
const price = (w: Walk, steps = 0) => Math.round((w.price + steps) * w.tick * 100) / 100;
function rnd(w: { seed: number }): number {
  w.seed = (w.seed * 48271) % 2147483647;
  return w.seed / 2147483647;
}
/** 09:15 of the weekday before. */
function previousSession(start: number): number {
  let t = start - 86_400_000;
  while ([0, 6].includes(new Date(t).getUTCDay())) t -= 86_400_000;
  return t;
}
