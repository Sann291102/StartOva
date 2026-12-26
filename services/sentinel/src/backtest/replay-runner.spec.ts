import { afterEach, describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { StrategyEngineService, type StrategyDefinition } from '../intelligence/strategy-engine.service';
import { ReplayRunnerService } from './replay-runner.service';
import { StrategyReplayService, type ReplayInput } from './strategy-replay.service';

/** Weekday sessions of 5-minute bars, 09:15 to 15:25 IST. TEST DATA. */
function makeBars(sessions: number): Candle[] {
  const bars: Candle[] = [];
  let price = 100;
  for (let day = Date.UTC(2026, 4, 4, 3, 45), made = 0; made < sessions; day += 86_400_000) {
    const weekday = new Date(day).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    made += 1;
    for (let b = 0; b < 75; b++) {
      const open = price;
      price = open + 0.05 + Math.sin(bars.length / 3) * 0.8;
      bars.push({
        timestamp: new Date(day + b * 300_000),
        open,
        high: Math.max(open, price) + 0.5,
        low: Math.min(open, price) - 0.5,
        close: price,
        volume: 1_000 + (bars.length % 7) * 250,
      });
    }
  }
  return bars;
}

const input = (bars: Candle[], over: Partial<ReplayInput> = {}): ReplayInput => ({
  symbol: 'NIFTY',
  bars,
  dailyBars: [],
  strategyId: null,
  minConfidence: 0,
  includeUnvalidated: true,
  ...over,
});

const runners: ReplayRunnerService[] = [];
function makeRunner(engine = new StrategyEngineService()): ReplayRunnerService {
  const runner = new ReplayRunnerService(engine);
  runners.push(runner);
  return runner;
}

afterEach(async () => {
  await Promise.all(runners.splice(0).map((r) => r.onModuleDestroy()));
});

// Each run starts a thread that loads the strategy engine, so these get longer than the suite's 5 s.
const THREAD = 60_000;

describe('ReplayRunnerService', () => {
  it('answers exactly what the replay answers in the same thread', async () => {
    const engine = new StrategyEngineService();
    const request = input(makeBars(4));
    const here = new StrategyReplayService(engine).replay(request);
    expect(here.signals.length).toBeGreaterThan(0);
    expect(await makeRunner(engine).run(request)).toEqual(here);
  }, THREAD);

  it('leaves the service free to do other work while a replay runs', async () => {
    let done = false;
    let turns = 0;
    const run = makeRunner()
      .run(input(makeBars(20)))
      .finally(() => {
        done = true;
      });
    while (!done) {
      await new Promise((r) => setTimeout(r, 5));
      turns += 1;
    }
    await run;
    expect(turns).toBeGreaterThan(10);
  }, THREAD);

  it('replays the strategies this service has loaded, not only the built-in ones', async () => {
    const engine = new StrategyEngineService();
    const mine: StrategyDefinition = { ...engine.getStrategies()[0], id: 'my-own-rules', name: 'My own rules', source: 'user-yaml' };
    const custom = StrategyEngineService.withStrategies([mine]);
    const out = await makeRunner(custom).run(input(makeBars(4)));
    expect(out.considered.map((c) => c.id)).toEqual(['my-own-rules']);
  }, THREAD);

  it('refuses an unknown strategy with the same words', async () => {
    await expect(makeRunner().run(input(makeBars(4), { strategyId: 'not-a-real-strategy' }))).rejects.toThrow(
      'Unknown or disabled strategy "not-a-real-strategy".',
    );
  }, THREAD);

  it('ends a running replay when the service shuts down', async () => {
    const runner = makeRunner();
    const run = runner.run(input(makeBars(60)));
    const ended = expect(run).rejects.toThrow('stopped');
    await runner.onModuleDestroy();
    await ended;
  }, THREAD);
});
