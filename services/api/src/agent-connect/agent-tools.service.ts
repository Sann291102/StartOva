import { HttpException, Injectable, Logger } from '@nestjs/common';
import { McpServer, type McpRequestContext } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { TaraToolsService } from '../ai/tools/tara-tools.service';
import { BacktestChoices } from '../backtest/backtest-choices';
import { BacktestService } from '../backtest/backtest.service';

/** What a program is told before it uses anything. */
const INSTRUCTIONS =
  'StartOva is a paper-trading and learning platform for Indian markets. These tools measure the market and test strategies on past prices. ' +
  'They give no advice, place no order and cannot start, stop or change a trading agent. Say what was measured and how many cases stand behind it. ' +
  'Do not tell the person what to buy or sell. A past result says nothing about a future one. What a tool reports as missing is missing: do not fill it in.';

const SYMBOL = z.string().regex(/^[A-Za-z0-9&_-]{1,30}$/).describe('NSE symbol, for example NIFTY, BANKNIFTY or RELIANCE');
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD');
/** So long a start waits for its result, so that a short test is one question and not three. */
const WAIT_MS = 20_000;
const DONE = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

type Row = Awaited<ReturnType<BacktestService['list']>>['rows'][number];
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/** A test in figures. Its single trades hold prices, and they stay in StartOva. */
export const brief = (b: Row) => ({
  id: b.id, label: b.label, status: b.status, why: b.failureReason, strategy: b.strategyName, symbol: b.symbol, timeframe: b.timeframe, from: day(b.startAt), to: day(b.endAt), barsRead: b.barCount,
  trades: b.totalTrades, resultPct: n(b.totalReturnPct), deepestFallPct: n(b.maxDrawdownPct), wonPct: n(b.winRatePct), profitFactor: n(b.profitFactor),
});

/**
 * Everything an outside program can do here, and there is no more than this list: an
 * order, a trading agent, a limit, a bill, candles and the paper account have no entry,
 * so there is nothing that could be asked for. The person comes from the connection,
 * never from what the program sends.
 */
@Injectable()
export class AgentToolsService {
  private readonly log = new Logger(AgentToolsService.name);

  constructor(private readonly tara: TaraToolsService, private readonly tests: BacktestService, private readonly choices: BacktestChoices) {}

  /** One server for one request, bound to the person of that request. */
  serverFor(ctx: McpRequestContext): McpServer {
    const userId = (ctx.authInfo?.extra as { userId?: unknown } | undefined)?.userId;
    if (typeof userId !== 'string' || !userId) throw new Error('An agent server needs its person.');
    const server = new McpServer({ name: 'startova', title: 'StartOva', version: '1.0.0' }, { instructions: INSTRUCTIONS });
    const look = { readOnlyHint: true, openWorldHint: false }, asked = (name: string, work: () => Promise<unknown>) => this.answer(name, work);

    server.registerTool('market_structure', { title: 'Structure of an instrument', description: 'Structure, newest break, behaviour, day type and indicators of one instrument, measured on finished bars. It holds a few prices (last close, last swings, averages) and no candles.', inputSchema: z.object({ symbol: SYMBOL, timeframe: z.enum(['5m', '15m', '1h', '1d']).default('15m') }), annotations: look },
      (a) => asked('market_structure', () => this.fromTara('get_market_structure', a, userId)));
    server.registerTool('past_in_numbers', { title: 'The past of an instrument in numbers', description: 'Volatility and where it stands in the year, the last move against a usual day, how often breakouts held with the number of cases, past losses, relation to NIFTY. Counts of the past, never a forecast.', inputSchema: z.object({ symbol: SYMBOL }), annotations: look },
      (a) => asked('past_in_numbers', () => this.fromTara('get_quant_context', a, userId)));
    server.registerTool('backtest_choices', { title: 'What can be tested', description: 'The strategies that can be tested, and for which days the prices of an instrument are stored. Call this before run_backtest.', inputSchema: z.object({ symbol: SYMBOL.optional() }), annotations: look },
      (a) => asked('backtest_choices', () => this.whatCanBeTested(a.symbol)));
    server.registerTool('run_backtest', { title: 'Test a strategy on past prices', description: 'Tests one strategy on stored prices with charges and slippage, and saves the test in the account of the person, under Backtesting. Uses one of their tests of the day. Places no order. A long test is still running when this answers: then read it with read_backtest.', inputSchema: z.object({ strategyId: z.string().min(1).max(80).describe('An id from backtest_choices'), symbol: SYMBOL, timeframe: z.enum(['15m', '1d']), from: DAY, to: DAY, label: z.string().max(80).optional() }), annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
      (a) => asked('run_backtest', () => this.run(userId, a)));
    server.registerTool('read_backtest', { title: 'Read a test', description: 'The result of one test of this person, in figures.', inputSchema: z.object({ id: z.uuid() }), annotations: look },
      (a) => asked('read_backtest', async () => this.full(await this.tests.get(userId, a.id))));
    server.registerTool('list_backtests', { title: 'Tests of this person', description: 'The newest tests of this person, in figures.', inputSchema: z.object({ limit: z.number().int().min(1).max(25).default(10) }), annotations: look },
      (a) => asked('list_backtests', async () => (await this.tests.list(userId, { limit: a.limit })).rows.map(brief)));
    return server;
  }

  /** The names of everything there is, for the page where a person allows it. */
  static readonly SAYS = ['Read how a stock or index is structured, and its past in numbers', 'Start a backtest in your account. It uses one of your tests of the day', 'Read the results of your backtests'];
  static readonly NEVER = ['Place, change or cancel an order, also on paper', 'Start, stop or change a trading agent or your limits', 'See your paper account, your bills or your keys'];

  private async fromTara(tool: string, args: Record<string, unknown>, userId: string): Promise<unknown> {
    return this.tara.invoke(tool, args, this.tara.createContext(userId));
  }

  private async whatCanBeTested(symbol: string | undefined) {
    const [strategies, names] = await Promise.all([this.choices.strategies(), this.choices.names()]), asked = symbol?.toUpperCase();
    const stored = names.filter((x) => !asked || x.symbol === asked).map((x) => ({ symbol: x.symbol, daily: x.day && [x.day.from, x.day.to], minutes15: x.m15 && [x.m15.from, x.m15.to] }));
    return { strategies: strategies.map((s) => ({ id: s.id, name: s.name, ...(s.intradayOnly ? { only: '15m' } : {}) })), stored: asked ? stored : stored.slice(0, 60), ...(asked || stored.length <= 60 ? {} : { more: `${stored.length - 60} more. Ask with a symbol.` }) };
  }

  private async run(userId: string, a: { strategyId: string; symbol: string; timeframe: string; from: string; to: string; label?: string }) {
    const { id } = await this.tests.create(userId, { strategyId: a.strategyId, symbol: a.symbol, timeframe: a.timeframe, startAt: a.from, endAt: `${a.to}T23:59:59+05:30`, label: a.label ?? 'From my own AI' });
    const until = Date.now() + WAIT_MS;
    for (;;) {
      const row = await this.tests.get(userId, id);
      if (DONE.has(row.status) || Date.now() >= until) return this.full(row);
      await new Promise((r) => setTimeout(r, 700));
    }
  }

  private full(row: Awaited<ReturnType<BacktestService['get']>>) {
    const m = (row.metrics ?? {}) as Record<string, unknown>;
    return { ...brief(row), averageWin: m.averageWin ?? null, averageLoss: m.averageLoss ?? null, sharpe: m.sharpe ?? null, chargesAndSlippage: n(row.totalFees) === null ? null : n(row.totalFees)! + (n(row.totalSlippage) ?? 0), timeInMarketPct: n(row.exposurePct), whyTradesEnded: m.exitReasons ?? null, leftOut: m.suppressed ?? null, ...(DONE.has(row.status) ? {} : { next: 'Still running. Read it again with read_backtest in a few seconds.' }) };
  }

  /** What went wrong is told in StartOva's own words when they were meant for a person, and not at all otherwise. */
  private async answer(name: string, work: () => Promise<unknown>) {
    try {
      return { content: [{ type: 'text' as const, text: JSON.stringify(await work()) }] };
    } catch (err) {
      const known = err instanceof HttpException && err.getStatus() < 500;
      if (!known) this.log.warn(`agent tool "${name}" failed: ${err instanceof Error ? err.message : String(err)}`);
      return { isError: true, content: [{ type: 'text' as const, text: known ? err.message : 'StartOva could not do this right now.' }] };
    }
  }
}
