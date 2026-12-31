import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Bar } from '@startova/strategy-core';
import type { ContractSelectorService } from '../autonomous/contract-selector.service';
import type { LeaderElectionService } from '../common/leader-election';
import { DisciplineService } from '../discipline/discipline.service';
import { ExecutionAccountService } from '../paper-execution/execution-account.service';
import { ExecutionControlService } from '../paper-execution/execution-control.service';
import type { ExecutionJournalService } from '../paper-execution/execution-journal.service';
import { ExecutionLifecycleService } from '../paper-execution/execution-lifecycle.service';
import { InstitutionalExecutionService } from '../paper-execution/institutional-execution.service';
import { PositionManagerService } from '../paper-execution/position-manager.service';
import { SetupsService } from '../paper-execution/setups.service';
import { ZoneExecutionService } from '../paper-execution/zone-execution.service';
import { PrismaService } from '../prisma/prisma.service';
import type { MarketPriceService } from '../sim/market-price.service';
import { OrderService } from '../sim/order.service';
import type { MarketIntelService } from '../workstation/market-intel.service';
import type { StructureScanService } from '../workstation/structure-scan.service';
import { InstitutionalMeasureService } from './institutional-measure.service';
import { InstitutionalProofService } from './institutional-proof.service';
import { InstitutionalViewService } from './institutional-view.service';
import { InstitutionalWatchService } from './institutional-watch.service';
import { entryGate } from './switches';
import { setupCandles } from './test-candles';

/**
 * From the candles to the click, on a REAL Postgres: the watcher stores a setup, a
 * trader trades it on paper, the setup is kept, and it opens from the order and the
 * position. REAL: the schema and its triggers, the paper order engine, the position
 * manager, recovery and account checks. STUBBED: the price bridge and NSE. Every
 * price is TEST DATA. Throwaway database only (TEST_DATABASE_URL).
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('institutional.db.spec refuses port 5433 (the shared dev database).');
const RUN = Date.now().toString(36).toUpperCase(), STOCK = `TESTINST${RUN}`, INDEX = `TESTIDX${RUN}`;
/** A Monday at noon in India. */
const RETURN = Date.parse('2026-12-28T12:00:00+05:30'), NOW = new Date(RETURN + 320_000);
const CALL = `${INDEX}:20270105:100:CE`;
const OPEN = entryGate(null, { INSTITUTIONAL_TRADERS: 'on', PAPER_EXECUTION_ENABLED: 'true', INSTITUTIONAL_PAPER_EXECUTION: 'on' } as NodeJS.ProcessEnv);
const CLOSED = entryGate(null, {} as NodeJS.ProcessEnv);
const prices = new Map<string, number>([[STOCK, 102], [INDEX, 102], [CALL, 10]]);
const candles = setupCandles(RETURN);

class StubPrices {
  constructor(private readonly prisma: PrismaService) {}
  async resolveInstrument(symbol: string) {
    const option = symbol.includes(':'), [underlying, ymd, strike, type] = symbol.split(':');
    return this.prisma.instrument.upsert({
      where: { symbol }, update: {},
      create: { symbol, displayName: `${symbol} (TEST DATA)`, exchange: 'NSE', exchangeSegment: option ? 'NSE_FNO' : 'NSE_EQ', securityId: `test-${symbol}`, type: option ? 'OPTION' : 'EQUITY', lotSize: option ? 65 : 1, tickSize: 0.05, active: true, ...(option ? { underlying, strikePrice: Number(strike), optionType: type as 'CE', expiryDate: new Date(`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}T10:00:00Z`) } : {}) },
    });
  }
  async getPrice(i: { symbol: string }) { const ltp = prices.get(i.symbol)!; return { ltp, bid: ltp - 0.05, ask: ltp + 0.05, marketOpen: true }; }
  async liveQuotes(symbols: string[], now = NOW) { return symbols.filter((s) => prices.has(s)).map((s) => ({ symbol: s, ltp: prices.get(s)!, bid: prices.get(s)! - 0.05, ask: prices.get(s)! + 0.05, marketOpen: true, previousClose: null, updatedAt: now })); }
  async feedFreshness() { return { quotedAt: NOW, marketOpen: true, instruments: 5 }; }
}
const leader = { register: () => undefined, isLeader: () => true } as unknown as LeaderElectionService;
const scan = { alsoRead: () => () => undefined, fetchCandles: async (): Promise<Bar[]> => candles } as unknown as StructureScanService;
const contracts = {
  resolveOption: async () => ({ ok: true, contract: { tradedSymbol: CALL, optionType: 'CE', strike: 100, expiry: new Date('2027-01-05T10:00:00Z'), tradable: { entry: 10, stop: 8, target: 15, firstReward: 12, risk: 2, reward: 5, rr: 2.5 }, premium: null, quotedSpreadPctOfMid: 1, rationale: [] } }),
} as unknown as ContractSelectorService;

describe.skipIf(!DATABASE_URL)('institutional traders, from the candles to the click (real Postgres)', () => {
  let prisma: PrismaService, traders: InstitutionalExecutionService, setups: SetupsService, watch: InstitutionalWatchService, manager: PositionManagerService, orders: OrderService, measure: InstitutionalMeasureService;
  let account = '', owner = '', stranger = '';
  const profile = (agent: string) => prisma.executionProfile.findUniqueOrThrow({ where: { name: `${agent}-${RUN}` } });

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.DISCIPLINE_OVERRIDE_SECRET ??= 'institutional-spec-secret-not-a-real-one';
    prisma = new PrismaService();
    await prisma.$connect();
    const market = new StubPrices(prisma) as unknown as MarketPriceService;
    orders = new OrderService(prisma, market, new DisciplineService(prisma));
    manager = new PositionManagerService(prisma, orders, market);
    const accounts = new ExecutionAccountService(prisma), control = new ExecutionControlService(prisma);
    const zone = new ZoneExecutionService(prisma, orders, market, accounts, manager, control, leader);
    const feed = { feed: async () => ({ marketOpen: false, stocks: [] }) } as unknown as MarketIntelService;
    measure = new InstitutionalMeasureService(prisma, leader, scan, feed);
    measure.pause = async () => undefined;
    traders = new InstitutionalExecutionService(prisma, orders, market, accounts, manager, control, leader, zone, contracts, measure);
    setups = new SetupsService(prisma, leader, scan);
    watch = new InstitutionalWatchService(prisma, scan, { forSetup: async () => ({ at: NOW.toISOString(), items: [] }) } as unknown as InstitutionalProofService, leader);
    const user = (tag: string, isAdmin = false) => prisma.user.create({ data: { email: `${tag}-${RUN.toLowerCase()}@agents.example.com`, country: 'IN', isAdmin } });
    account = (await user('inst-account')).id;
    owner = (await user('inst-owner', true)).id;
    stranger = (await user('inst-stranger')).id;
    for (const agent of ['institutional-stocks', 'institutional-options']) {
      await prisma.executionProfile.create({
        data: { name: `${agent}-${RUN}`, agent, symbol: 'NSE_FNO', accountUserId: account, accountScope: 'SYSTEM_PAPER', environment: 'PAPER', enabled: true, productType: 'MIS', orderType: 'MARKET', maxOpenPositions: 3, maxOrdersPerDay: 6, maxLossPerDay: 10_000, capitalAllocationPct: 20, riskPerTradePct: 0.5, rewardPerTradePct: 1.5, trailStepPoints: 0, squareOffMinute: 910, maxQuoteAgeMs: 15_000 },
      });
    }
  }, 60_000);
  afterAll(async () => { await prisma?.$disconnect(); });

  it('the watcher stores the setup once, and a second read of the same candles changes nothing', async () => {
    await watch.read(STOCK, candles, true, true);
    const [first] = await prisma.institutionalSetup.findMany({ where: { symbol: STOCK, state: 'returned' } });
    expect(first).toMatchObject({ side: 'long', biggerResult: 'pass', stepsDone: 8 });
    await watch.read(STOCK, candles, true, true);
    const again = await prisma.institutionalSetup.findMany({ where: { symbol: STOCK, state: 'returned' } });
    expect(again).toHaveLength(1);
    expect(again[0].updatedAt).toEqual(first.updatedAt);
    await watch.read(INDEX, candles, false, true);
  });

  it('watching alone opens nothing, and an unarmed trader opens nothing', async () => {
    const p = await profile('institutional-stocks');
    expect((await traders.run(p, CLOSED, NOW)).state).toBe('watching');
    expect((await traders.run({ ...p, enabled: false }, OPEN, NOW)).state).toBe('disarmed');
    expect((await traders.run(p, OPEN, new Date('2026-12-28T15:00:00+05:30'))).state).toBe('market_closed');
    expect(await prisma.executionIntent.count({ where: { profileId: p.id } })).toBe(0);
  });

  it('trades the return once on paper, with the setup kept beside it', async () => {
    const p = await profile('institutional-stocks');
    expect(await traders.run(p, OPEN, NOW)).toMatchObject({ state: 'ready', opened: 1 });
    expect(await traders.run(p, OPEN, NOW)).toMatchObject({ opened: 0 });
    const [intent, ...more] = await prisma.executionIntent.findMany({ where: { profileId: p.id }, include: { position: true, order: true } });
    expect(more).toHaveLength(0);
    expect(intent).toMatchObject({ status: 'FILLED', side: 'BUY', instrumentKind: 'EQUITY' });
    expect(intent.order!.placedByAgent).toBe('institutional-stocks');
    expect(Number(intent.position!.stopPrice)).toBeLessThan(98.2);
    expect(await prisma.setupRecord.count({ where: { tradeKey: `intent:${intent.id}` } })).toBe(1);
  });

  it('the setup cannot be changed or deleted afterwards', async () => {
    await expect(prisma.setupRecord.updateMany({ where: { symbol: STOCK }, data: { side: 'short' } })).rejects.toThrow(/append-only/);
    await expect(prisma.setupRecord.deleteMany({ where: { symbol: STOCK } })).rejects.toThrow(/append-only/);
  });

  it('opens from the position and from the order, with prices for an admin account alone', async () => {
    const position = await prisma.position.findFirstOrThrow({ where: { userId: account, instrument: { symbol: STOCK } } }), order = await prisma.order.findFirstOrThrow({ where: { userId: account, instrument: { symbol: STOCK } } });
    for (const a of [await setups.ofPosition(account, position.id), await setups.ofOrder(account, order.id)]) {
      expect(a).toMatchObject({ status: 'ok', setup: { symbol: STOCK, side: 'long', agent: 'Institutional Stock Trader', prices: false, plan: null, live: { status: 'open', stop: null } } });
      expect(JSON.stringify(a)).not.toContain('101.6');
    }
    await prisma.user.update({ where: { id: account }, data: { isAdmin: true } });
    const seen = await setups.ofPosition(account, position.id);
    expect(seen).toMatchObject({ status: 'ok', setup: { prices: true, contract: null } });
    if (seen.status === 'ok') expect(seen.setup.steps.find((s) => s.key === 'order_block')).toMatchObject({ top: 101.6, bottom: 100.3 });
    await prisma.user.update({ where: { id: account }, data: { isAdmin: false } });
    await expect(setups.ofOrder(stranger, order.id)).rejects.toThrow(/no such order/i);
    await expect(setups.ofPosition(stranger, position.id)).rejects.toThrow(/no such position/i);
    await expect(setups.ofTrade(stranger, `intent:${order.executionIntentId}`)).rejects.toThrow(/no such setup/i);
    expect((await setups.ofTrade(owner, `intent:${order.executionIntentId}`)).status).toBe('ok');
  });

  it('an index setup is traded as a call, and closed when the INDEX reaches the target', async () => {
    const p = await profile('institutional-options');
    const pass = await traders.run(p, OPEN, NOW);
    expect(pass.opened).toBe(1); // the stock is held already, so only the index is taken
    const intent = await prisma.executionIntent.findFirstOrThrow({ where: { profileId: p.id, status: 'FILLED' }, include: { position: true } });
    expect(intent).toMatchObject({ contractSymbol: CALL, optionType: 'CE', symbol: INDEX });
    expect(intent.quantity % 65).toBe(0);
    const position = await prisma.position.findFirstOrThrow({ where: { userId: account, instrument: { symbol: CALL } } });
    await prisma.user.update({ where: { id: account }, data: { isAdmin: true } });
    expect(await setups.ofPosition(account, position.id)).toMatchObject({ status: 'ok', setup: { symbol: INDEX, contract: { optionType: 'CE', strike: 100, expiry: '2027-01-05', plan: { stop: 8, target: 15 } } } });

    prices.set(INDEX, 118); prices.set(CALL, 12); // the premium alone is under its own target
    await traders.run(p, CLOSED, NOW); // exits run although entries are closed
    const after = await prisma.executionPosition.findUniqueOrThrow({ where: { intentId: intent.id } });
    expect(after).toMatchObject({ state: 'EXITING', exitReason: 'TARGET' });
    expect((await prisma.position.findUniqueOrThrow({ where: { id: position.id } })).quantity).toBe(0);
    const exit = await prisma.order.findFirstOrThrow({ where: { exitOfIntentId: intent.id } });
    expect(await setups.ofOrder(account, exit.id)).toMatchObject({ status: 'ok', setup: { symbol: INDEX } });
    // Once the agent has let go of it, a chart that is still open keeps the setup instead of calling it a trade of one's own.
    await new ExecutionLifecycleService(prisma, orders, { write: async () => undefined } as unknown as ExecutionJournalService).reconcile();
    expect((await prisma.executionPosition.findUniqueOrThrow({ where: { intentId: intent.id } })).state).toBe('CLOSED');
    expect(await setups.ofPosition(account, position.id)).toMatchObject({ status: 'ok', setup: { symbol: INDEX, live: { status: 'closed', exitReason: 'TARGET' } } });
  });

  it('the position manager works the stop of a stock like that of every agent', async () => {
    prices.set(STOCK, 97);
    await manager.manageAll(NOW);
    const p = await prisma.executionPosition.findFirstOrThrow({ where: { userId: account, symbol: STOCK } });
    expect(p.exitReason).toBe('STOP');
  });

  it('a trade of an agent that was there before gets its setup by itself, from candles closed at its decision', async () => {
    const alpha = await prisma.executionProfile.create({ data: { name: `alpha-${RUN}`, agent: 'sentinel-alpha', symbol: INDEX, accountUserId: account, accountScope: 'SYSTEM_PAPER', environment: 'PAPER', enabled: false } });
    prices.set(INDEX, 102); prices.set(CALL, 10);
    const intent = await prisma.executionIntent.create({
      data: { profileId: alpha.id, idempotencyKey: `alpha-${RUN}`, status: 'FILLED', agent: 'sentinel-alpha', strategyId: 'agent-smc-structure-shift', strategyName: 'Smart Money Structure Shift', symbol: INDEX, underlyingSpot: 102, side: 'BUY', optionType: 'CE', bias: 'bullish', strike: 100, contractSymbol: CALL, lots: 1, quantity: 65, productType: 'MIS', orderType: 'MARKET', plannedEntryPrice: 10, stopPrice: 8, targetPrice: 16, decidedAt: new Date(RETURN - 20 * 60_000) },
    });
    const order = await orders.placeOrder(account, { symbol: CALL, side: 'BUY', type: 'MARKET', quantity: 65, productType: 'MIS', placedByAgent: 'sentinel-alpha', executionIntentId: intent.id });
    const a = await setups.ofOrder(account, order.id);
    expect(a).toMatchObject({ status: 'ok', setup: { strategy: 'Smart Money Structure Shift', timeframe: '15m', contract: { symbol: CALL }, plan: { entry: 102, stop: null, target: null } } });
    if (a.status !== 'ok') return;
    expect(a.setup.steps.filter((s) => s.price !== undefined || s.top !== undefined).length).toBeGreaterThan(1);
    for (const s of a.setup.steps) expect(Math.max(s.at ?? 0, s.to ?? 0)).toBeLessThan(RETURN - 20 * 60_000);
  });

  it('an order placed by hand says so and draws nothing', async () => {
    const own = await orders.placeOrder(stranger, { symbol: STOCK, side: 'BUY', type: 'MARKET', quantity: 1, productType: 'MIS' });
    expect(await setups.ofOrder(stranger, own.id)).toMatchObject({ status: 'none', reason: 'not_an_agent' });
  });

  it('the test of the rules is stored, and too few trades keep "measured" closed', async () => {
    await measure.run([STOCK, INDEX]);
    const t = await measure.latest();
    expect(t).toMatchObject({ passed: false, read: 2, symbols: 2 });
    expect(t!.report.conditions.map((c) => c.key)).toEqual(['enough', 'above_zero', 'beats_random', 'steps_help']);
    expect(entryGate(t, { INSTITUTIONAL_TRADERS: 'on', PAPER_EXECUTION_ENABLED: 'true', INSTITUTIONAL_PAPER_EXECUTION: 'measured' } as NodeJS.ProcessEnv).code).toBe('test_not_passed');
  });

  it('the tab: an admin account sees trades and prices, everybody else the agents and the steps alone', async () => {
    const view = new InstitutionalViewService(prisma, watch, measure, { ofTheDay: async () => [] } as unknown as InstitutionalProofService, traders, setups);
    const admin = await view.overview(owner), other = await view.overview(stranger);
    expect(admin.owner!.trades.some((t) => t.contract === CALL)).toBe(true);
    expect(admin.owner!.test!.passed).toBe(false);
    expect(other.owner).toBeNull();
    const mine = other.setups.filter((s) => s.symbol === STOCK || s.symbol === INDEX);
    expect(mine.length).toBeGreaterThan(0);
    for (const s of mine) { expect(s).toMatchObject({ watch: null, levels: null }); for (const p of s.steps) expect(p).not.toHaveProperty('price'); }
    expect(JSON.stringify(mine)).not.toMatch(/101\.6|98\.2|100\.3/);
    expect(other.gate.text).toBe('Watching only, no trades.');
    expect(other.agents.map((a) => a.id)).toEqual(['institutional-watcher', 'institutional-analyst', 'institutional-tester', 'institutional-stocks', 'institutional-options']);
  });
});
