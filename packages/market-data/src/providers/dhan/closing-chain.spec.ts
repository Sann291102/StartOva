import { describe, expect, it } from 'vitest';
import { DhanUpstreamError } from './dhan-fault';
import { ClosingChains, buildClosingChain, closeOf, closingLeg, lastCloseBefore, nearestStrikes, type DailyBars } from './closing-chain';

const ist = (text: string) => Date.parse(`${text}+05:30`);
const midnight = (day: string) => ist(`${day}T00:00:00`) / 1000;
/** The figures of NIFTY 29 DEC 25300 CALL in the shape Dhan sends them, on made-up days. */
const BARS: DailyBars = {
  timestamp: [midnight('2026-12-24'), midnight('2026-12-25')],
  close: [262.5, 114.15],
  volume: [66050465, 128538215],
  open_interest: [2539875, 7606430],
};
const NIGHT = ist('2026-12-25T23:00:00');

describe('lastCloseBefore', () => {
  it('is today after 15:30, the day before until then, and Friday through a weekend', () => {
    expect(lastCloseBefore(NIGHT)).toBe(ist('2026-12-25T15:30:00'));
    expect(lastCloseBefore(ist('2026-12-25T15:29:00'))).toBe(ist('2026-12-24T15:30:00'));
    expect(lastCloseBefore(ist('2026-12-27T20:00:00'))).toBe(ist('2026-12-25T15:30:00'));
    expect(lastCloseBefore(ist('2026-12-28T09:20:00'))).toBe(ist('2026-12-25T15:30:00'));
  });
});

describe('nearestStrikes', () => {
  it('takes the ones around the price, in order, each once', () => {
    expect(nearestStrikes([25500, 25100, 25200, 25300, 25300, 25400], 25280, 3)).toEqual([25200, 25300, 25400]);
    expect(nearestStrikes([], 100)).toEqual([]);
  });
});

describe('closingLeg', () => {
  it('takes the close, the volume and the open interest of the last day and the one before', () => {
    const hit = closingLeg(BARS, NIGHT);
    expect(hit?.day).toBe('2026-12-25');
    expect(hit?.leg).toMatchObject({ ltp: 114.15, previousClose: 262.5, oi: 7606430, previousOi: 2539875, volume: 128538215 });
  });

  it('never works out what a bar does not carry', () => {
    expect(closingLeg(BARS, NIGHT)?.leg).toMatchObject({ iv: 0, bid: 0, ask: 0, delta: null, theta: null, gamma: null, vega: null });
  });

  it('leaves out the bar of a session that is still running', () => {
    expect(closingLeg(BARS, ist('2026-12-25T11:00:00'))).toMatchObject({ day: '2026-12-24', leg: { ltp: 262.5, previousClose: 0 } });
  });

  it('is null without a real close', () => {
    expect(closingLeg(null, NIGHT)).toBeNull();
    expect(closingLeg({}, NIGHT)).toBeNull();
    expect(closingLeg({ timestamp: [midnight('2026-12-25')], close: [0] }, NIGHT)).toBeNull();
  });
});

describe('buildClosingChain', () => {
  it('puts calls and puts beside their strikes, one request at a time', async () => {
    let running = 0;
    let most = 0;
    const chain = await buildClosingChain([25200, 25300, 25400], async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      return BARS;
    }, NIGHT);
    expect(chain?.day).toBe('2026-12-25');
    expect(chain?.strikes.map((s) => [s.strike, s.ce?.ltp, s.pe?.ltp])).toEqual([[25200, 114.15, 114.15], [25300, 114.15, 114.15], [25400, 114.15, 114.15]]);
    expect(most).toBe(1);
  });

  it('shows no older price as this close, and no strike without any', async () => {
    const old: DailyBars = { timestamp: [midnight('2026-12-23')], close: [9], volume: [1], open_interest: [1] };
    const chain = await buildClosingChain([1, 2], async (strike, type) => (strike === 1 ? (type === 'CE' ? BARS : old) : null), NIGHT);
    expect(chain?.strikes).toHaveLength(1);
    expect(chain?.strikes[0]).toMatchObject({ strike: 1, pe: null });
    expect(await buildClosingChain([1], async () => null, NIGHT)).toBeNull();
  });

  it('stops asking at the first fault', async () => {
    let asked = 0;
    const strikes = Array.from({ length: 20 }, (_, i) => i + 1);
    await expect(buildClosingChain(strikes, async () => { asked++; throw new Error('429'); }, NIGHT)).rejects.toThrow('429');
    expect(asked).toBe(1);
  });
});

describe('ClosingChains', () => {
  const limited = () => new DhanUpstreamError('rate-limit', 429, 'too many', '/charts/historical');
  const settle = () => new Promise((r) => setTimeout(r, 5));
  const setup = (options = {}) => {
    const clock = { now: NIGHT, rested: 0 };
    const faults: unknown[] = [];
    const chains = new ClosingChains({ now: () => clock.now, sleep: async (ms) => { clock.rested += ms; }, onFault: (e) => faults.push(e), ...options });
    return { chains, clock, faults };
  };

  it('answers at once, builds behind it, and builds a finished day only once', async () => {
    const { chains, clock } = setup();
    let reads = 0;
    const read = async () => { reads++; return BARS; };
    const ask = () => chains.ask('NIFTY|2026-12-29', () => [1, 2], read);
    expect(ask()).toEqual({ chain: null, building: true });
    expect(ask()).toEqual({ chain: null, building: true });
    await settle();
    expect(ask()).toMatchObject({ chain: { day: '2026-12-25' }, building: false });
    clock.now += 5 * 3_600_000;
    expect(ask().building).toBe(false);
    expect(reads).toBe(4);
  });

  it('waits a rate limit out and goes on where it was', async () => {
    const { chains, clock, faults } = setup();
    let reads = 0;
    const ask = () => chains.ask('A', () => [1, 2], async () => { if (++reads === 3) throw limited(); return BARS; });
    ask();
    await settle();
    expect(ask().chain?.strikes).toHaveLength(2);
    expect(reads).toBe(5);
    expect(clock.rested).toBe(16_000);
    expect(faults).toEqual([]);
  });

  it('gives up on a limit that stays and on any other fault, and tries again later', async () => {
    for (const fault of [limited(), new DhanUpstreamError('upstream', 502, 'bad gateway', '/charts/historical')]) {
      const { chains, clock, faults } = setup();
      const ask = () => chains.ask('A', () => [1], async () => { throw fault; });
      ask();
      await settle();
      expect(faults).toEqual([fault]);
      expect(ask()).toEqual({ chain: null, building: false });
      clock.now += 31_000;
      expect(ask().building).toBe(true);
      await settle();
    }
  });

  it('looks again for a close that was not in the bars yet, and shows the older one meanwhile', async () => {
    const { chains, clock } = setup();
    const old: DailyBars = { timestamp: [midnight('2026-12-24')], close: [5], volume: [1], open_interest: [1] };
    let bars = old;
    const ask = () => chains.ask('A', () => [1], async () => bars);
    ask();
    await settle();
    expect(ask()).toMatchObject({ chain: { day: '2026-12-24' }, building: false });
    bars = BARS;
    clock.now += 40 * 60_000;
    expect(ask().building).toBe(false);
    clock.now += 21 * 60_000;
    expect(ask()).toMatchObject({ chain: { day: '2026-12-24' }, building: true });
    await settle();
    expect(ask()).toMatchObject({ chain: { day: '2026-12-25' }, building: false });
  });

  it('starts only so many builds, and lets only so many wait', async () => {
    const few = setup({ maxBuilds: 2, windowMs: 1000 });
    const one = async () => BARS;
    for (const name of ['A', 'B']) few.chains.ask(name, () => [1], one);
    expect(few.chains.ask('C', () => [1], one)).toEqual({ chain: null, building: false });
    await settle();
    few.clock.now += 1001;
    expect(few.chains.ask('C', () => [1], one).building).toBe(true);

    const queue = setup({ maxWaiting: 1 });
    const got = ['A', 'B', 'C'].map((name) => queue.chains.ask(name, () => [1], one).building);
    expect(got).toEqual([true, true, false]);
  });
});

it('closes at 15:30 IST', () => expect(new Date(closeOf('2026-12-25')).toISOString()).toBe('2026-12-25T10:00:00.000Z'));
