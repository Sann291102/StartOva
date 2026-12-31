import { describe, expect, it } from 'vitest';
import { biggerPicture, type Bar } from '@startova/strategy-core';
import { assessSetupEntry, levelReached, sizeByRisk, type SetupEntryFacts } from '../paper-execution/institutional-execution';
import { forReader, ruleSteps, storedRules, zoneSteps, type StoredSetup } from '../paper-execution/setup-record';
import { Measurement, minuteOfDay, randomTrades, seeded, simulate, tradesOf } from './measure';
import { fiiDii, footprintAt, indicators, optionOi, participantOi } from './proof';
import { entryGate } from './switches';
import { setupCandles } from './test-candles';
import { watchedSetups } from './watch';

const RETURN = Date.parse('2026-12-28T12:00:00+05:30');
const bars = setupCandles(RETURN);
const bar = (t: number, o: number, h: number, l: number, c: number): Bar => ({ t, o, h, l, c, v: 1 });
const at = (hm: string, i = 0) => Date.parse(`2026-12-28T${hm}:00+05:30`) + i * 300_000;

describe('the switches', () => {
  const env = (more: Record<string, string>) => ({ INSTITUTIONAL_TRADERS: 'on', PAPER_EXECUTION_ENABLED: 'true', ...more }) as NodeJS.ProcessEnv;
  it('opens nothing unless every switch says so', () => {
    expect(entryGate({ passed: true }, {} as NodeJS.ProcessEnv).allowed).toBe(false);
    expect(entryGate({ passed: true }, env({})).code).toBe('watch_only');
    expect(entryGate({ passed: true }, { ...env({ INSTITUTIONAL_PAPER_EXECUTION: 'on' }), PAPER_EXECUTION_ENABLED: 'false' }).code).toBe('paper_engine_off');
    expect(entryGate({ passed: true }, env({ INSTITUTIONAL_PAPER_EXECUTION: 'on', SQUARE_OFF_SWEEP_ENABLED: 'false' })).code).toBe('no_square_off');
  });
  it('"measured" waits for a test that passed, "on" does not', () => {
    const m = env({ INSTITUTIONAL_PAPER_EXECUTION: 'measured' });
    expect([entryGate(null, m).code, entryGate({ passed: false }, m).code, entryGate({ passed: true }, m).code]).toEqual(['not_measured', 'test_not_passed', 'open']);
    expect(entryGate(null, env({ INSTITUTIONAL_PAPER_EXECUTION: 'on' })).allowed).toBe(true);
  });
});

describe('the watcher', () => {
  it('sees the return on the newest candle, with the larger charts on its side', () => {
    expect(biggerPicture(bars, 'long').result).toBe('pass');
    const s = watchedSetups('TEST', bars).find((x) => x.state === 'returned')!;
    expect(s).toMatchObject({ side: 'long', returnedAt: RETURN, biggerResult: 'pass', watchResult: null, levels: { extreme: 98.2, blockTop: 101.6, blockBottom: 100.3 } });
  });
  it('follows what the plan would have done, from the open of the next candle', () => {
    const later = setupCandles(RETURN, [[102, 104, 101.8, 103.8], [103.8, 108, 103.5, 107.5], [107.5, 113, 107, 112.8], [112.8, 118, 112, 117]]);
    const s = watchedSetups('TEST', later).find((x) => x.returnedAt === RETURN)!;
    expect(s.watchResult).toBe('target');
    expect(s.watchPlan!.entry).toBe(102);
    expect(s.watchR!).toBeGreaterThan(2.8);
    expect(s.watchR!).toBeLessThan(3); // costs are paid
  });
});

describe('the test on past candles decides every doubt against the trade', () => {
  it('a candle over both levels is a stop', () => {
    expect(simulate([bar(at('10:00'), 100, 120, 90, 110)], 0, 'long', 95, 115)).toMatchObject({ result: 'stop', exit: 95 });
    expect(simulate([bar(at('10:00'), 100, 120, 90, 110)], 0, 'short', 105, 85)).toMatchObject({ result: 'stop', exit: 105 });
  });
  it('a gap past the stop fills at the open, which costs more than 1R', () => {
    const t = simulate([bar(at('10:00'), 100, 101, 99, 100), bar(at('10:05'), 90, 91, 89, 90)], 0, 'long', 95, 115)!;
    expect(t.exit).toBe(90);
    expect(t.r).toBeLessThan(-2);
  });
  it('closes everything at 15:10, and pays costs on a flat trade', () => {
    const t = simulate([bar(at('15:00'), 100, 101, 99, 100), bar(at('15:05'), 100, 101, 99, 100), bar(at('15:10'), 100, 200, 99, 150)], 0, 'long', 95, 115)!;
    expect(t).toMatchObject({ result: 'session_end', exit: 100 });
    expect(t.r).toBeLessThan(0);
    expect(minuteOfDay(t.exitAt)).toBe(910);
  });
  it('enters after the return and never on it', () => {
    const later = setupCandles(RETURN, [[102, 104, 101.8, 103.8], [103.8, 118, 103.5, 117]]);
    const [t] = tradesOf('TEST', later);
    expect(t.at).toBe(RETURN + 300_000);
  });
  it('random entries are repeatable and keep side, stop and target distance', () => {
    const later = setupCandles(RETURN, [[102, 104, 101.8, 103.8], [103.8, 118, 103.5, 117]]), real = tradesOf('TEST', later);
    expect(randomTrades('TEST', later, real, seeded(1))).toEqual(randomTrades('TEST', later, real, seeded(1)));
  });
  it('a handful of trades never passes, however good', () => {
    const m = new Measurement();
    m.add('TEST', setupCandles(RETURN, [[102, 104, 101.8, 103.8], [103.8, 118, 103.5, 117]]));
    const r = m.report();
    expect(r.all.averageR!).toBeGreaterThan(2);
    expect(r.conditions.find((c) => c.key === 'enough')!.passed).toBe(false);
    expect(r.passed).toBe(false);
    expect(new Measurement().report().passed).toBe(false);
  });
});

describe('the readings', () => {
  it('a missing source leans nowhere', () => {
    for (const p of [fiiDii(null), participantOi(null), optionOi(null), footprintAt([], { top: 2, bottom: 1 }), ...indicators([])]) expect(p).toMatchObject({ available: false, leans: null, asOf: null });
    expect(optionOi({ spot: 100, at: 'x', strikes: [{ strike: 95, pe: { oi: 5, previousOi: 0 }, ce: null }, { strike: 105, ce: { oi: 5, previousOi: 0 }, pe: null }] }).available).toBe(false);
  });
  it('reads open interest on the two sides of price', () => {
    const p = optionOi({ spot: 100, at: '2026-12-28T06:00:00Z', strikes: [{ strike: 95, pe: { oi: 130, previousOi: 100 }, ce: null }, { strike: 105, ce: { oi: 90, previousOi: 100 }, pe: null }] });
    expect(p.leans).toBe('long');
    expect(p.text).toMatch(/rose 30% at the put strikes.*fell 10% at the call strikes/);
  });
  it('counts only prints inside the block, and calls the side an estimate', () => {
    const p = footprintAt([{ minute: new Date(RETURN), levels: [{ price: 101, buyVolume: 80, sellVolume: 20 }, { price: 109, buyVolume: 0, sellVolume: 999 }] }], { top: 101.6, bottom: 100.3 });
    expect(p).toMatchObject({ leans: 'long' });
    expect(p.text).toContain('80%');
    expect(p.text).toContain('estimate');
  });
  it('never says that institutions bought here', () => {
    const flow = fiiDii({ session: '24-Dec-2026', rows: [{ category: 'FII', net: -1200 }, { category: 'DII', net: 900 }] });
    expect(flow.leans).toBe('short');
    expect(flow.text).toContain('not this stock');
  });
});

describe('the entry', () => {
  const facts = (over: Partial<SetupEntryFacts> = {}): SetupEntryFacts => ({
    now: new Date(RETURN + 320_000), minuteOfDay: 12 * 60 + 5, lastEntryMinute: 885, entry: 102, maxQuoteAgeMs: 15_000, feedFresh: true, feedDetail: 'fresh',
    setup: { side: 'long', state: 'returned', returnedAt: new Date(RETURN), biggerResult: 'pass', levels: { atr: 2, extreme: 98.2, blockTop: 101.6, blockBottom: 100.3, nextPool: null } },
    quote: { ltp: 102, updatedAt: new Date(RETURN + 319_000), marketOpen: true }, ...over,
  });
  it('takes a fresh return with a live price at the block', () => {
    const a = assessSetupEntry(facts());
    expect(a.ok).toBe(true);
    expect(a.plan!.stop).toBeCloseTo(97.7);
  });
  it.each([
    ['setup-returned', { setup: { ...facts().setup, state: 'waiting_return' } }],
    ['setup-fresh', { now: new Date(RETURN + 13 * 60_000) }],
    ['setup-bigger-picture', { setup: { ...facts().setup, biggerResult: 'not_assessed' } }],
    ['setup-before-cutoff', { minuteOfDay: 885 }],
    ['stock-quote-fresh', { quote: { ltp: 102, updatedAt: new Date(RETURN), marketOpen: true } }],
    ['price-at-block', { quote: { ltp: 104, updatedAt: new Date(RETURN + 319_000), marketOpen: true } }],
    ['setup-risk', { entry: 104 }],
  ] as const)('refuses by name: %s', (id, over) => {
    expect(assessSetupEntry(facts(over as Partial<SetupEntryFacts>)).failedCheckId).toBe(id);
  });
  it('sizes whole lots and never moves the stop', () => {
    const base = { equity: 1_000_000, riskPct: 0.5, allocationPct: 20 };
    expect(sizeByRisk({ ...base, entry: 100, stop: 96, lotSize: 1 }).quantity).toBe(1250);
    expect(sizeByRisk({ ...base, entry: 140, stop: 100, lotSize: 65 }).quantity).toBe(65);
    expect(sizeByRisk({ ...base, entry: 140, stop: 40, lotSize: 65 })).toMatchObject({ quantity: 0, checkId: 'risk-budget' });
  });
  it('an option is closed by the level of its stock or index', () => {
    const plan = { stop: 95, target: 115 };
    expect([levelReached('long', 95, plan), levelReached('long', 115, plan), levelReached('long', 100, plan)]).toEqual(['STOP', 'TARGET', null]);
    expect([levelReached('short', 105, { stop: 105, target: 85 }), levelReached('short', 85, { stop: 105, target: 85 })]).toEqual(['STOP', 'TARGET']);
  });
});

describe('the setup of the agents that already trade', () => {
  it('an index agent: each confirmed rule at its place on the 15-minute candles', () => {
    const { steps } = ruleSteps(storedRules([{ ruleId: 'structure_break_confirmed', note: 'Break at 105.2' }, { ruleId: 'order_block_mitigated', note: 'x' }, { id: 'data-quality', passed: true }], null), bars, 'long');
    expect(steps.map((s) => s.label)).toEqual(['Break of structure', 'Order block']);
    expect(steps[0].price).toBeGreaterThan(0);
    expect(steps[1].top!).toBeGreaterThan(steps[1].bottom!);
  });
  it('falls back to the rules of the catalogue when only gates were stored', () => {
    expect(storedRules([{ id: 'confidence-floor', passed: true }], 'agent-opening-range-expansion').map((r) => r.id)).toContain('orb_breakout');
  });
  it('the zone agent: its zone, and no candle after the decision', () => {
    const steps = zoneSteps({ side: 'bull', zone: { top: 101.6, bottom: 98.2, formedAt: new Date(RETURN - 7 * 300_000) }, candleAt: new Date(RETURN), checks: [{ key: 'latest_bos', result: 'pass' }] }, [...bars, bar(RETURN + 300_000, 1, 999, 1, 999)]);
    expect(steps.find((s) => s.key === 'order_block')).toMatchObject({ top: 101.6, bottom: 98.2 });
    for (const s of steps) expect(Math.max(s.at ?? 0, s.to ?? 0)).toBeLessThanOrEqual(RETURN);
  });
});

describe('who sees what', () => {
  const row: StoredSetup = {
    id: 'r', tradeKey: 'intent:i', agent: 'institutional-options', strategyId: 's', strategyName: 'S', ruleVersion: 'v', symbol: 'NIFTY', timeframe: '5m', side: 'long', decidedAt: new Date(RETURN), candleAt: new Date(RETURN),
    steps: [{ key: 'order_block', label: 'Order block', result: 'pass', text: 'Block at 24010.5 to 24031.2', at: 1, top: 24031.2, bottom: 24010.5 }], plan: { entry: 24030, stop: 23990, target: 24150 },
    contract: { symbol: 'NIFTY:20261229:24000:CE', optionType: 'CE', strike: 24000, expiry: '2026-12-29', entry: 140, stop: 118, target: 201 }, proof: null,
  };
  const live = { status: 'open' as const, quantity: 65, entry: 140.5, entryAt: null, stop: 118, exit: null, exitAt: null, exitReason: null, realizedPnl: null };
  it('an admin account sees every price', () => {
    expect(forReader(row, live, 'A', true)).toMatchObject({ prices: true, plan: { stop: 23990 }, contract: { plan: { stop: 118 } }, live: { stop: 118 } });
  });
  it('everybody else sees the steps and no price of the agent', () => {
    const text = JSON.stringify(forReader(row, live, 'A', false));
    for (const secret of ['23990', '24150', '24031.2', '24010.5', '24030', '118', '201']) expect(text).not.toContain(secret);
    expect(text).toContain('Order block');
    expect(text).toContain('140.5'); // their own fill
  });
});
