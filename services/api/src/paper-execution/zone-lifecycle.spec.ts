import { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { LeaderElectionService } from '../common/leader-election';
import { DisciplineService } from '../discipline/discipline.service';
import { PrismaService } from '../prisma/prisma.service';
import type { LivePrice, MarketPriceService } from '../sim/market-price.service';
import { OrderService } from '../sim/order.service';
import { ExecutionAccountService } from './execution-account.service';
import { ExecutionCalibrationService } from './execution-calibration.service';
import { ExecutionControlService } from './execution-control.service';
import { ExecutionJournalService } from './execution-journal.service';
import { ExecutionLifecycleService } from './execution-lifecycle.service';
import { PositionManagerService } from './position-manager.service';
import { ZONE_AGENT } from './zone-execution';
import { ZoneBookService } from './zone-book.service';
import { ZoneExecutionService } from './zone-execution.service';

/**
 * The zone agent's lifecycle (M4-B), end to end, against a REAL Postgres.
 *
 * REAL: the schema (including the append-only DecisionRecord trigger), the
 * zone executor, `OrderService` (margin, charges, fills, realized P&L), the
 * position manager and its short-side decisions, the outcome reconciler and
 * the journal.
 *
 * STUBBED: only the Dhan bridge (`MarketPriceService`), so a price path can be
 * driven deterministically. Every price, zone and record below is TEST DATA:
 * the symbols start with TESTZ and every record summary says TEST DATA.
 *
 * DecisionRecord rows cannot be deleted (that is the point of the trigger), so
 * each run uses fresh TESTZ symbols. Run it against a throwaway database only:
 *
 *     TEST_DATABASE_URL=postgresql://… npx vitest run src/paper-execution/zone-lifecycle.spec.ts
 */

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
const RUN = Date.now().toString(36).toUpperCase();
const BULL = `TESTZB${RUN}`;
const BEAR = `TESTZS${RUN}`;
const STALE = `TESTZQ${RUN}`;
// Verification symbols (risk, duplicates, square-off, stale and invalidated data).
const RISK = `TESTZR${RUN}`;
const DUP = `TESTZD${RUN}`;
const RAISE = `TESTZX${RUN}`;
const OLD = `TESTZO${RUN}`;
const INV = `TESTZI${RUN}`;
const NOQ = `TESTZN${RUN}`;
const FEED = `TESTZF${RUN}`;
const LATE = `TESTZL${RUN}`;
// Orphan-recovery symbols.
const LINK = `TESTZK${RUN}`;
const PART = `TESTZP${RUN}`;
const LOOSE = `TESTZU${RUN}`;
const CARRY = `TESTZC${RUN}`;
// A Sentinel-shaped F&O contract on the same paper account (TEST DATA).
const SENT_OPT = `TESTZOPT${RUN}:CE`;
const ALL_SYMBOLS = [BULL, BEAR, STALE, RISK, DUP, RAISE, OLD, INV, NOQ, FEED, LATE, LINK, PART, LOOSE, CARRY];
const PROFILE = `zone-lifecycle-${RUN}`;

/** TEST DATA prices by symbol; the stub serves them as live quotes. */
const prices = new Map<string, number>();
let simulatedNow = new Date();
let quoteAgeMs = 1_000;
let feedAgeMs = 800;

class StubMarketPrice {
  constructor(private readonly prisma: PrismaService) {}
  async resolveInstrument(symbol: string) {
    // Like the real one: a second pass that creates the same row tries again.
    const save = () => this.prisma.instrument.upsert({
      where: { symbol },
      create: {
        symbol, displayName: `${symbol} (TEST DATA)`, exchange: 'NSE', exchangeSegment: 'NSE_EQ', securityId: `test-${symbol}`,
        type: 'EQUITY', lotSize: 1, tickSize: 0.05, active: true,
      },
      update: { active: true },
    });
    return save().catch(save);
  }
  async getPrice(instrument: { symbol: string }): Promise<LivePrice> {
    const ltp = prices.get(instrument.symbol) ?? 100;
    return { ltp, bid: round2(ltp - 0.05), ask: round2(ltp + 0.05), marketOpen: true };
  }
  async liveQuotes(symbols: string[]) {
    return symbols
      .filter((s) => prices.has(s))
      .map((s) => {
        const ltp = prices.get(s)!;
        return { symbol: s, ltp, bid: round2(ltp - 0.05), ask: round2(ltp + 0.05), marketOpen: true, previousClose: null, updatedAt: new Date(simulatedNow.getTime() - quoteAgeMs) };
      });
  }
  async feedFreshness() {
    return { quotedAt: new Date(simulatedNow.getTime() - feedAgeMs), marketOpen: true, instruments: 4 };
  }
}

/** A weekday at the given IST minute, next Monday, so the session window passes. */
function marketHours(minute: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7));
  const utc = minute - 330;
  d.setUTCHours(Math.floor(utc / 60), utc % 60, 0, 0);
  return d;
}

const passingChecks = (side: 'bull' | 'bear') =>
  [
    ['board_rank', 'pass'], ['vwap_side', 'fail'], ['latest_bos', 'pass'], ['zone_unbroken', 'pass'],
    ['impulse_gap', 'pass'], ['recent_sweep', 'fail'], ['zone_fresh', 'pass'], ['sector_agrees', 'not_assessed'], ['timeframes_agree', 'not_assessed'],
  ].map(([key, result]) => ({ key, label: key, result, detail: `TEST DATA ${side} ${key}` }));

/** The engine does not wait for its evaluation log, so a reader has to. */
const written = <T>(read: () => Promise<T | null>): Promise<T> =>
  vi.waitFor(async () => {
    const row = await read();
    if (row === null) throw new Error('the evaluation is not in the log yet');
    return row;
  }, { timeout: 5_000 });

describe.skipIf(!DATABASE_URL)('the zone agent lifecycle on the existing paper engine', () => {
  let prisma: PrismaService;
  let zone: ZoneExecutionService;
  let manager: PositionManagerService;
  let lifecycle: ExecutionLifecycleService;
  let control: ExecutionControlService;
  let orders: OrderService;
  let marketPriceStub: MarketPriceService;
  let leaderStub: LeaderElectionService;
  let profileId = '';
  let accountId = '';

  async function seedRecord(symbol: string, side: 'bull' | 'bear', zoneTop: number, zoneBottom: number, at: Date) {
    const formedAt = new Date(at.getTime() - 60 * 60_000);
    const z = await prisma.structureZone.create({
      data: { symbol, kind: side === 'bull' ? 'demand' : 'supply', top: zoneTop, bottom: zoneBottom, formedAt, ruleVersion: 'structure-v1', status: 'touched', touches: 1 },
    });
    await prisma.structureSnapshot.upsert({
      where: { symbol },
      create: { symbol, ruleVersion: 'structure-v1', lastClosedAt: at, scannedAt: at, evidence: {} },
      update: {},
    });
    const recordKey = `${symbol}|${side}|${formedAt.getTime()}|structure-v1`;
    const base = { recordKey, symbol, side, zoneId: z.id, moveOn: [], invalidate: [], ruleVersion: 'structure-v1', scanAt: at };
    await prisma.decisionRecord.create({
      data: { ...base, seq: 1, state: 'waiting_retest', reasonCode: 'zone_formed', summary: 'TEST DATA: zone formed', checks: passingChecks(side), candleAt: new Date(at.getTime() - 40 * 60_000) },
    });
    const entry = await prisma.decisionRecord.create({
      data: { ...base, seq: 2, state: 'retest_in_progress', prevState: 'waiting_retest', reasonCode: 'zone_touched', summary: 'TEST DATA: first retest', checks: passingChecks(side), candleAt: new Date(at.getTime() - 6 * 60_000) },
    });
    return { recordKey, entry, zoneId: z.id, base };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.DISCIPLINE_OVERRIDE_SECRET ??= 'zone-lifecycle-spec-secret-not-a-real-one';
    prisma = new PrismaService();
    await prisma.$connect();

    const marketPrice = new StubMarketPrice(prisma) as unknown as MarketPriceService;
    marketPriceStub = marketPrice;
    orders = new OrderService(prisma, marketPrice, new DisciplineService(prisma));
    const calibration = new ExecutionCalibrationService(prisma);
    const journal = new ExecutionJournalService(prisma, calibration);
    lifecycle = new ExecutionLifecycleService(prisma, orders, journal);
    manager = new PositionManagerService(prisma, orders, marketPrice);
    control = new ExecutionControlService(prisma);
    const leader = { register: () => undefined, isLeader: () => true } as unknown as LeaderElectionService;
    leaderStub = leader;
    zone = new ZoneExecutionService(prisma, orders, marketPrice, new ExecutionAccountService(prisma), manager, control, leader);

    // A SYSTEM_PAPER machine account (no password, no Google identity).
    const account = await prisma.user.create({ data: { email: `zone-lifecycle-${RUN.toLowerCase()}@agents.example.com`, country: 'IN' } });
    accountId = account.id;
    const profile = await prisma.executionProfile.create({
      data: {
        name: PROFILE, agent: ZONE_AGENT, symbol: 'NSE_FNO_STOCKS', accountUserId: accountId, accountScope: 'SYSTEM_PAPER',
        environment: 'PAPER', enabled: true, productType: 'MIS', orderType: 'MARKET', maxOpenPositions: 10, maxOrdersPerDay: 20,
        maxLossPerDay: 10_000_000, capitalAllocationPct: 20, riskPerTradePct: 0.5, rewardPerTradePct: 1.5, trailStepPoints: 0, squareOffMinute: 910,
      },
    });
    profileId = profile.id;
  }, 60_000);

  afterAll(async () => {
    if (!prisma) return;
    await control.setHalt({ halted: false, operator: 'zone-lifecycle-spec' }).catch(() => undefined);
    const intents = await prisma.executionIntent.findMany({ where: { profileId }, select: { id: true } });
    const ids = intents.map((i) => i.id);
    await prisma.executionJournal.deleteMany({ where: { profileId } });
    await prisma.order.updateMany({ where: { executionIntentId: { in: ids } }, data: { executionIntentId: null } });
    await prisma.order.updateMany({ where: { exitOfIntentId: { in: ids } }, data: { exitOfIntentId: null } });
    await prisma.executionPosition.deleteMany({ where: { intentId: { in: ids } } });
    await prisma.executionOutcome.deleteMany({ where: { intentId: { in: ids } } });
    await prisma.executionIntent.deleteMany({ where: { profileId } });
    await prisma.executionProfile.deleteMany({ where: { id: profileId } });
    await prisma.trade.deleteMany({ where: { userId: accountId } });
    await prisma.position.deleteMany({ where: { userId: accountId } });
    await prisma.order.deleteMany({ where: { userId: accountId } });
    await prisma.paperWallet.deleteMany({ where: { userId: accountId } });
    await prisma.disciplineSession.deleteMany({ where: { userId: accountId } });
    await prisma.auditEvent.deleteMany({ where: { userId: accountId } });
    await prisma.user.deleteMany({ where: { id: accountId } });
    await prisma.structureZone.deleteMany({ where: { symbol: { in: ALL_SYMBOLS } } });
    await prisma.structureSnapshot.deleteMany({ where: { symbol: { in: ALL_SYMBOLS } } });
    await prisma.$disconnect();
  });

  it('enters a long on a first retest, traced to the record, through the paper OMS', async () => {
    const at = marketHours(10 * 60 + 31);
    simulatedNow = at;
    const { entry } = await seedRecord(BULL, 'bull', 102, 100, at);
    prices.set(BULL, 101.5);

    const pass = await zone.runZoneProfile(profileId, at);
    const mine = pass.entries.find((e) => e.symbol === BULL);
    expect(mine?.outcome, mine?.reason).toBe('executed');

    const intent = await prisma.executionIntent.findUnique({ where: { id: mine!.intentId! }, include: { order: true, position: true, outcome: true } });
    expect(intent!.instrumentKind).toBe('EQUITY');
    expect(intent!.decisionRecordId).toBe(entry.id);
    expect(intent!.decisionRecordSeq).toBe(2);
    expect(intent!.optionType).toBeNull();
    expect(intent!.strike).toBeNull();
    expect(intent!.confidence).toBeNull();
    expect(intent!.side).toBe('BUY');
    expect(intent!.order!.productType).toBe('MIS');
    expect(intent!.order!.placedByAgent).toBe(ZONE_AGENT);
    expect(intent!.order!.status).toBe('FILLED');
    // Stop beyond the zone bottom (100 - 0.2 buffer), target 3R from the real fill.
    const entryPrice = Number(intent!.position!.entryPrice);
    expect(Number(intent!.position!.stopPrice)).toBe(99.8);
    expect(Number(intent!.position!.targetPrice)).toBeCloseTo(entryPrice + 3 * (entryPrice - 99.8), 2);
    expect(intent!.outcome!.result).toBe('OPEN');

    // The ledger names the decision.
    const ledger = await written(() => prisma.executionEvaluationLog.findFirst({ where: { profileId, intentId: intent!.id } }));
    expect(ledger!.outcome).toBe('FILLED');
  }, 60_000);

  it('never places a second order for the same record', async () => {
    const at = marketHours(10 * 60 + 32);
    simulatedNow = at;
    await zone.runZoneProfile(profileId, at);
    const orders = await prisma.order.count({ where: { userId: accountId, instrument: { symbol: BULL } } });
    expect(orders).toBe(1);
  }, 60_000);

  it('closes the long when its evidence record becomes Invalidated, and books the outcome', async () => {
    const at = marketHours(10 * 60 + 36);
    simulatedNow = at;
    const opened = await prisma.executionIntent.findFirst({ where: { profileId, symbol: BULL }, include: { position: true } });
    const record = await prisma.decisionRecord.findUnique({ where: { id: opened!.decisionRecordId! } });
    await prisma.decisionRecord.create({
      data: {
        recordKey: record!.recordKey, seq: 3, symbol: BULL, side: 'bull', zoneId: record!.zoneId, state: 'invalidated', prevState: 'retest_in_progress',
        reasonCode: 'zone_broken', summary: 'TEST DATA: a closed candle went beyond the far edge', checks: [], moveOn: [], invalidate: [],
        ruleVersion: 'structure-v1', candleAt: new Date(at.getTime() - 6 * 60_000), scanAt: at,
      },
    });
    prices.set(BULL, 100.4);
    await zone.runZoneProfile(profileId, at);

    const position = await prisma.executionPosition.findUnique({ where: { id: opened!.position!.id } });
    expect(['EXITING', 'CLOSED']).toContain(position!.state);
    expect(position!.exitReason).toBe('INVALIDATED');
    expect(position!.exitDetail).toMatch(/^thesis-invalidated: evidence record entry #3 \(zone_broken\)/);

    await lifecycle.reconcile();
    const outcome = await prisma.executionOutcome.findUnique({ where: { intentId: opened!.id } });
    expect(outcome!.exitReason).toBe('INVALIDATED');
    expect(outcome!.result).toBe('LOSS');
    expect(Number(outcome!.realizedPnl)).toBeLessThan(0);
  }, 60_000);

  it('opens an MIS short on a supply-zone retest, and the manager stops it out ABOVE the stop', async () => {
    const at = marketHours(11 * 60 + 1);
    simulatedNow = at;
    await seedRecord(BEAR, 'bear', 200, 198, at);
    prices.set(BEAR, 199);
    const pass = await zone.runZoneProfile(profileId, at);
    const mine = pass.entries.find((e) => e.symbol === BEAR);
    expect(mine?.outcome, mine?.reason).toBe('executed');

    const intent = await prisma.executionIntent.findUnique({ where: { id: mine!.intentId! }, include: { position: true } });
    expect(intent!.side).toBe('SELL');
    expect(intent!.bias).toBe('bearish');
    expect(Number(intent!.position!.stopPrice)).toBe(200.2);
    expect(Number(intent!.position!.targetPrice)).toBeLessThan(Number(intent!.position!.entryPrice));
    const oms = await prisma.position.findFirst({ where: { userId: accountId, instrument: { symbol: BEAR } } });
    expect(oms!.quantity).toBeLessThan(0); // a real short on the paper book

    // Hold below the stop, then the ask crosses it.
    prices.set(BEAR, 199.5);
    await manager.manageAll(at);
    expect((await prisma.executionPosition.findUnique({ where: { id: intent!.position!.id } }))!.state).toBe('OPEN');
    prices.set(BEAR, 200.3);
    await manager.manageAll(at);
    const after = await prisma.executionPosition.findUnique({ where: { id: intent!.position!.id } });
    expect(after!.exitReason).toBe('STOP');
    // Best seen is the LOWEST price, worst the HIGHEST.
    expect(Number(after!.highWaterPrice)).toBeLessThanOrEqual(Number(after!.entryPrice));
    expect(Number(after!.lowWaterPrice)).toBeGreaterThanOrEqual(Number(after!.entryPrice));

    await lifecycle.reconcile();
    const flat = await prisma.position.findFirst({ where: { userId: accountId, instrument: { symbol: BEAR } } });
    expect(flat!.quantity).toBe(0);
    const outcome = await prisma.executionOutcome.findUnique({ where: { intentId: intent!.id } });
    expect(outcome!.result).toBe('LOSS');
  }, 60_000);

  it('shows both closed trades in the agent paper book, per stock and per check, read from the same tables', async () => {
    // `marketHours` is next Monday and the exits carry today's date, so one day
    // back from Monday finds them on some weekdays only. Eight days always do.
    const book = await new ZoneBookService(prisma, control, zone).book(8, marketHours(15 * 60));
    const mine = book.perStock.filter((r) => r.symbol === BULL || r.symbol === BEAR);
    expect(mine.map((r) => r.symbol).sort()).toEqual([BEAR, BULL].sort());
    for (const row of mine) expect(row).toMatchObject({ trades: 1, losses: 1, wins: 0 });
    const closed = book.closed.filter((c) => c.symbol === BULL || c.symbol === BEAR);
    expect(closed.map((c) => c.side).sort()).toEqual(['long', 'short']);
    for (const c of closed) {
      expect(c.realizedPnl).toBeLessThan(0);
      expect(c.rMultiple).not.toBeNull();
      expect(c.rMultiple!).toBeLessThan(0);
    }
    // Every closed trade carried its record's checks; the gating ones read pass.
    const bos = book.perCheck.find((r) => r.key === 'latest_bos')!;
    expect(bos.pass.trades).toBeGreaterThanOrEqual(2);
    expect(book.switches).toHaveProperty('timerRunning');
  }, 60_000);

  it('refuses to enter on a stale stock quote, and writes no intent', async () => {
    const at = marketHours(11 * 60 + 31);
    simulatedNow = at;
    await seedRecord(STALE, 'bull', 52, 50, at);
    prices.set(STALE, 51);
    quoteAgeMs = 60_000;
    try {
      const pass = await zone.runZoneProfile(profileId, at);
      const mine = pass.entries.find((e) => e.symbol === STALE);
      expect(mine?.outcome).toBe('not-valid-now');
      expect(await prisma.executionIntent.count({ where: { profileId, symbol: STALE } })).toBe(0);
      const ledger = await written(() => prisma.executionEvaluationLog.findFirst({ where: { profileId, symbol: STALE }, orderBy: { at: 'desc' } }));
      expect(ledger!.checkId).toBe('stock-quote-fresh');
    } finally {
      quoteAgeMs = 1_000;
    }
  }, 60_000);

  it('enters nothing while an operator halt is in force, or when the profile is disarmed', async () => {
    const at = marketHours(11 * 60 + 32);
    simulatedNow = at;
    await control.setHalt({ halted: true, reason: 'zone lifecycle spec', operator: 'zone-lifecycle-spec' });
    try {
      expect((await zone.runZoneProfile(profileId, at)).outcome).toBe('halted');
    } finally {
      await control.setHalt({ halted: false, operator: 'zone-lifecycle-spec' });
    }
    await prisma.executionProfile.update({ where: { id: profileId }, data: { enabled: false } });
    try {
      expect((await zone.runZoneProfile(profileId, at)).outcome).toBe('disabled');
    } finally {
      await prisma.executionProfile.update({ where: { id: profileId }, data: { enabled: true } });
    }
  }, 60_000);

  it('enters nothing outside the session', async () => {
    const saturday = new Date(marketHours(11 * 60).getTime() - 2 * 86_400_000);
    expect((await zone.runZoneProfile(profileId, saturday)).outcome).toBe('market-closed');
    expect((await zone.runZoneProfile(profileId, marketHours(15 * 60 + 20))).outcome).toBe('market-closed');
  }, 60_000);

  // ---- Verification (owner checklist, 2026-12-20) -------------------------

  it('sizes 0.5% risk against the ACTUAL shared paper wallet, capped by the 20% allocation', async () => {
    const at = marketHours(12 * 60);
    simulatedNow = at;
    // A wide zone so the risk budget, not the allocation, binds.
    await seedRecord(RISK, 'bull', 110, 100, at);
    prices.set(RISK, 105);
    const wallet = await prisma.paperWallet.findUnique({ where: { userId: accountId } });
    const equity = round2(Number(wallet!.cashBalance) + Number(wallet!.marginUsed));

    const pass = await zone.runZoneProfile(profileId, at);
    const mine = pass.entries.find((e) => e.symbol === RISK);
    expect(mine?.outcome, mine?.reason).toBe('executed');
    const intent = await prisma.executionIntent.findUnique({ where: { id: mine!.intentId! }, include: { position: true } });

    expect(Number(intent!.walletEquity)).toBeCloseTo(equity, 2);
    // The budget is 0.5% of that equity (kept in riskPlan); the intent's
    // riskBudget column holds the risk actually taken at the stop, as for Sentinel.
    const riskBudget = round2(equity * 0.005);
    expect((intent!.riskPlan as { riskBudget: number }).riskBudget).toBeCloseTo(riskBudget, 2);
    expect(Number(intent!.riskBudget)).toBeLessThanOrEqual(riskBudget);
    const planned = Number(intent!.plannedEntryPrice);
    const stop = Number(intent!.stopPrice);
    expect(stop).toBe(99); // zone bottom 100 minus a 1.0 buffer (10% of the zone height)
    const dist = planned - stop;
    const qty = intent!.quantity;
    expect(qty).toBeGreaterThan(0);
    expect(qty * dist).toBeLessThanOrEqual(riskBudget + 0.01); // never more than 0.5% at the planned stop
    expect((qty + 1) * dist).toBeGreaterThan(riskBudget); // and not undersized
    expect(qty * planned).toBeLessThanOrEqual(round2(equity * 0.2) + 0.01); // within the allocation, no leverage
    // At the price actually paid, the loss at the stop is still about 0.5%.
    const fill = Number(intent!.position!.entryPrice);
    expect(qty * (fill - stop)).toBeLessThanOrEqual(riskBudget * 1.01);
  }, 60_000);

  it('places ONE order for one record even when two passes race, and none for a second record on an open stock', async () => {
    const at = marketHours(12 * 60 + 20);
    simulatedNow = at;
    await seedRecord(DUP, 'bull', 52, 50, at);
    prices.set(DUP, 51);
    const [a, b] = await Promise.all([zone.runZoneProfile(profileId, at), zone.runZoneProfile(profileId, at)]);
    // Exactly one pass executes; the other either loses the unique-key race
    // ('duplicate') or already sees the record as acted on and skips it.
    const outcomes = [a, b].map((p) => p.entries.find((e) => e.symbol === DUP)?.outcome);
    expect(outcomes.filter((o) => o === 'executed')).toHaveLength(1);
    for (const o of outcomes) expect(['executed', 'duplicate', undefined]).toContain(o);
    expect(await prisma.order.count({ where: { userId: accountId, instrument: { symbol: DUP } } })).toBe(1);
    expect(await prisma.executionIntent.count({ where: { profileId, symbol: DUP } })).toBe(1);

    // A NEW record (a different zone) on the same stock while it is open: refused.
    const later = marketHours(12 * 60 + 25);
    simulatedNow = later;
    await seedRecord(DUP, 'bull', 52.5, 50.5, later);
    const again = await zone.runZoneProfile(profileId, later);
    const refusals = again.entries.filter((e) => e.symbol === DUP).map((e) => e.outcome);
    expect(refusals.length).toBeGreaterThan(0);
    expect(refusals).not.toContain('executed');
    expect(await prisma.order.count({ where: { userId: accountId, instrument: { symbol: DUP } } })).toBe(1);
  }, 60_000);

  it('never retries a submission that raised, because the order may already be on the book', async () => {
    const at = marketHours(12 * 60 + 40);
    simulatedNow = at;
    await seedRecord(RAISE, 'bull', 52, 50, at);
    prices.set(RAISE, 51);
    // The OMS fills the order, then the call raises (as if the link write failed).
    const real = orders.placeOrder.bind(orders);
    orders.placeOrder = (async (...args: Parameters<OrderService['placeOrder']>) => {
      await real(...args);
      throw new Error('TEST DATA: raised after the fill');
    }) as OrderService['placeOrder'];
    try {
      const first = await zone.runZoneProfile(profileId, at);
      expect(first.entries.find((e) => e.symbol === RAISE)?.outcome).toBe('failed');
    } finally {
      orders.placeOrder = real;
    }
    // "Restart": a fresh executor with no memory, reading only the database.
    const restarted = new ZoneExecutionService(prisma, orders, marketPriceStub, new ExecutionAccountService(prisma), manager, control, leaderStub);
    const next = marketHours(12 * 60 + 41);
    simulatedNow = next;
    const second = await restarted.runZoneProfile(profileId, next);
    // The record already has a submission, so it is not a candidate again; the
    // order carried its intent link from the OMS's own transaction, so recovery
    // adopts the filled position under management instead.
    expect(second.entries.find((e) => e.symbol === RAISE)).toBeUndefined();
    expect(second.recovery.adopted).toBe(1);
    expect(await prisma.order.count({ where: { userId: accountId, instrument: { symbol: RAISE } } })).toBe(1);
    const intent = await prisma.executionIntent.findFirst({ where: { profileId, symbol: RAISE }, include: { order: true, position: true, outcome: true } });
    expect(intent!.status).toBe('FILLED');
    expect(intent!.position!.state).toBe('OPEN');
    expect(Number(intent!.position!.stopPrice)).toBe(49.8);
    expect(intent!.position!.quantity).toBe(intent!.order!.filledQuantity);
    expect(intent!.outcome!.result).toBe('OPEN');

    // Idempotent: another pass adopts nothing and places nothing.
    const again = await restarted.runZoneProfile(profileId, marketHours(12 * 60 + 42));
    expect(again.recovery).toMatchObject({ adopted: 0, flattened: 0, booked: 0 });
    expect(await prisma.order.count({ where: { userId: accountId, instrument: { symbol: RAISE } } })).toBe(1);
    expect(await prisma.executionPosition.count({ where: { profileId, symbol: RAISE } })).toBe(1);

    // And the database itself refuses a second order for the same intent: the
    // whole fill rolls back, so the paper position does not grow.
    const held = (await prisma.position.findFirst({ where: { userId: accountId, instrument: { symbol: RAISE } } }))!.quantity;
    await expect(
      orders.placeOrder(accountId, { symbol: RAISE, side: 'BUY', type: 'MARKET', quantity: 1, productType: 'MIS', placedByAgent: ZONE_AGENT, executionIntentId: intent!.id }),
    ).rejects.toThrow();
    expect(await prisma.order.count({ where: { userId: accountId, instrument: { symbol: RAISE } } })).toBe(1);
    expect((await prisma.position.findFirst({ where: { userId: accountId, instrument: { symbol: RAISE } } }))!.quantity).toBe(held);
  }, 60_000);

  it('does not enter on a record older than the latest closed candle (scan paused, e.g. expired Dhan login)', async () => {
    const seededAt = marketHours(13 * 60);
    await seedRecord(OLD, 'bull', 52, 50, seededAt);
    prices.set(OLD, 51);
    // The scan wrote nothing since: 13 minutes later the entry's candle is 19 minutes old.
    const at = new Date(seededAt.getTime() + 13 * 60_000);
    simulatedNow = at;
    const pass = await zone.runZoneProfile(profileId, at);
    expect(pass.entries.find((e) => e.symbol === OLD)).toBeUndefined();
    expect(await prisma.executionIntent.count({ where: { profileId, symbol: OLD } })).toBe(0);
  }, 60_000);

  it('does not enter when the record has been invalidated since its retest', async () => {
    const at = marketHours(13 * 60 + 20);
    simulatedNow = at;
    const { base } = await seedRecord(INV, 'bull', 52, 50, at);
    await prisma.decisionRecord.create({
      data: { ...base, seq: 3, state: 'invalidated', prevState: 'retest_in_progress', reasonCode: 'zone_broken', summary: 'TEST DATA: zone broken', checks: passingChecks('bull'), candleAt: new Date(at.getTime() - 60_000) },
    });
    prices.set(INV, 51);
    const pass = await zone.runZoneProfile(profileId, at);
    // Its newest entry is Invalidated, so the record is not a candidate at all
    // (and tryEntry's record-current check would refuse it if it were; see zone-execution.spec).
    expect(pass.entries.find((e) => e.symbol === INV)).toBeUndefined();
    expect(await prisma.executionIntent.count({ where: { profileId, symbol: INV } })).toBe(0);
  }, 60_000);

  it('does not enter when the bridge has no quote for the stock (feed down or Dhan login expired)', async () => {
    const at = marketHours(13 * 60 + 40);
    simulatedNow = at;
    await seedRecord(NOQ, 'bull', 52, 50, at);
    prices.delete(NOQ);
    const pass = await zone.runZoneProfile(profileId, at);
    expect(pass.entries.find((e) => e.symbol === NOQ)?.outcome).toBe('not-valid-now');
    expect(await prisma.executionIntent.count({ where: { profileId, symbol: NOQ } })).toBe(0);
  }, 60_000);

  it('does not enter when the market feed as a whole is stale', async () => {
    const at = marketHours(14 * 60);
    simulatedNow = at;
    await seedRecord(FEED, 'bull', 52, 50, at);
    prices.set(FEED, 51);
    feedAgeMs = 120_000;
    try {
      const pass = await zone.runZoneProfile(profileId, at);
      expect(pass.entries.find((e) => e.symbol === FEED)?.outcome).toBe('not-valid-now');
      expect(await prisma.executionIntent.count({ where: { profileId, symbol: FEED } })).toBe(0);
    } finally {
      feedAgeMs = 800;
    }
  }, 60_000);

  // ---- Orphaned-position recovery (owner checklist, 2026-12-20) -----------

  it('never attaches an agent order to a decision by guesswork, even an exact symbol/side/quantity/time match', async () => {
    const at = marketHours(14 * 60 + 15);
    simulatedNow = at;
    await seedRecord(LINK, 'bull', 52, 50, at);
    prices.set(LINK, 51);
    // TEST DATA: the order fills WITHOUT its link (a path that did not write it),
    // then the call raises. Its intent matches it on every field but the link.
    const real = orders.placeOrder.bind(orders);
    orders.placeOrder = (async (userId: string, input: Parameters<OrderService['placeOrder']>[1]) => {
      await real(userId, { ...input, executionIntentId: undefined });
      throw new Error('TEST DATA: raised after the fill, link not written');
    }) as OrderService['placeOrder'];
    try {
      expect((await zone.runZoneProfile(profileId, at)).entries.find((e) => e.symbol === LINK)?.outcome).toBe('failed');
    } finally {
      orders.placeOrder = real;
    }
    const order = await prisma.order.findFirst({ where: { userId: accountId, instrument: { symbol: LINK } } });
    const intent = await prisma.executionIntent.findFirst({ where: { profileId, symbol: LINK } });
    expect(order!.executionIntentId).toBeNull();
    expect([order!.side, order!.quantity]).toEqual([intent!.side, intent!.quantity]);

    // "Restart": a fresh executor with no memory, reading only the database.
    const restarted = new ZoneExecutionService(prisma, orders, marketPriceStub, new ExecutionAccountService(prisma), manager, control, leaderStub);
    const after = marketHours(14 * 60 + 17);
    simulatedNow = after;
    const pass = await restarted.runZoneProfile(profileId, after);
    // Not adopted under the decision it resembles: the order stays unowned...
    expect(pass.recovery.adopted).toBe(0);
    expect((await prisma.order.findUnique({ where: { id: order!.id } }))!.executionIntentId).toBeNull();
    const untouched = await prisma.executionIntent.findUnique({ where: { id: intent!.id }, include: { order: true, position: true } });
    expect(untouched!.order).toBeNull();
    expect(untouched!.position).toBeNull();
    // ...and the position it left has an exit path: closed as unowned, by the agent, reduce-only.
    expect(pass.recovery.flattened).toBeGreaterThanOrEqual(1);
    const oms = await prisma.position.findFirst({ where: { userId: accountId, instrument: { symbol: LINK } } });
    expect(oms!.quantity).toBe(0);
    const close = await prisma.order.findFirst({ where: { userId: accountId, instrument: { symbol: LINK }, side: 'SELL' } });
    expect(close!.placedByAgent).toBe(ZONE_AGENT);
    expect(close!.executionIntentId).toBeNull();
    // Never re-entered: the record already has a decision.
    expect(pass.entries.find((e) => e.symbol === LINK)).toBeUndefined();
    expect(await prisma.order.count({ where: { userId: accountId, instrument: { symbol: LINK } } })).toBe(2);
  }, 60_000);

  it('adopts only the filled part of a partially filled order, cancels the rest, and the manager can then exit it', async () => {
    const at = marketHours(14 * 60 + 31);
    simulatedNow = at;
    await seedRecord(PART, 'bull', 52, 50, at);
    prices.set(PART, 51);
    const real = orders.placeOrder.bind(orders);
    orders.placeOrder = (async (userId: string, input: Parameters<OrderService['placeOrder']>[1]) => {
      const filled = await real(userId, input);
      // TEST DATA: the OMS reports twice the size with only half filled.
      await prisma.order.update({ where: { id: filled.id }, data: { quantity: filled.quantity * 2, status: 'PARTIALLY_FILLED' } });
      throw new Error('TEST DATA: raised on a partial fill');
    }) as OrderService['placeOrder'];
    try {
      await zone.runZoneProfile(profileId, at);
    } finally {
      orders.placeOrder = real;
    }
    const next = marketHours(14 * 60 + 32);
    simulatedNow = next;
    const pass = await zone.runZoneProfile(profileId, next);
    expect(pass.recovery).toMatchObject({ adopted: 1, cancelled: 1 });
    const intent = await prisma.executionIntent.findFirst({ where: { profileId, symbol: PART }, include: { order: true, position: true } });
    expect(intent!.order!.status).toBe('CANCELLED');
    expect(intent!.position!.quantity).toBe(intent!.order!.filledQuantity);
    expect(intent!.position!.quantity).toBe(intent!.order!.quantity / 2);

    // Monitoring is real: the position manager exits the adopted position.
    prices.set(PART, 49.7); // below its 49.8 stop
    await manager.manageAll(next);
    await lifecycle.reconcile();
    const closed = await prisma.executionPosition.findUnique({ where: { id: intent!.position!.id } });
    expect(closed!.exitReason).toBe('STOP');
    const oms = await prisma.position.findFirst({ where: { userId: accountId, instrument: { symbol: PART } } });
    expect(oms!.quantity).toBe(0);
  }, 60_000);

  it('closes an open MIS position on the agent account that no managed position owns', async () => {
    const at = marketHours(14 * 60 + 45);
    simulatedNow = at;
    prices.set(LOOSE, 40);
    // TEST DATA: an MIS buy on the agent account with no intent at all.
    await orders.placeOrder(accountId, { symbol: LOOSE, side: 'BUY', type: 'MARKET', quantity: 10, productType: 'MIS' });
    const pass = await zone.runZoneProfile(profileId, at);
    expect(pass.recovery.flattened).toBeGreaterThanOrEqual(1);
    const oms = await prisma.position.findFirst({ where: { userId: accountId, instrument: { symbol: LOOSE } } });
    expect(oms!.quantity).toBe(0);
    const close = await prisma.order.findFirst({ where: { userId: accountId, instrument: { symbol: LOOSE }, side: 'SELL' } });
    expect(close!.placedByAgent).toBe(ZONE_AGENT);
  }, 60_000);

  it('leaves a Sentinel F&O decision, its order and its position on the same account untouched', async () => {
    const at = marketHours(14 * 60 + 50);
    simulatedNow = at;
    // TEST DATA: a Sentinel-shaped option contract, profile, decision and fill.
    await prisma.instrument.upsert({
      where: { symbol: SENT_OPT },
      create: {
        symbol: SENT_OPT, displayName: `${SENT_OPT} (TEST DATA)`, exchange: 'NSE', exchangeSegment: 'NSE_FNO', securityId: `test-${SENT_OPT}`,
        type: 'OPTION', lotSize: 1, tickSize: 0.05, active: true,
      },
      update: {},
    });
    prices.set(SENT_OPT, 100);
    const sentinel = await prisma.executionProfile.create({
      data: {
        name: `${PROFILE}-sentinel`, agent: 'sentinel-test', symbol: 'NIFTY', accountUserId: accountId, accountScope: 'SYSTEM_PAPER',
        environment: 'PAPER', enabled: false, productType: 'MIS', orderType: 'MARKET', maxOpenPositions: 1, maxOrdersPerDay: 1,
        maxLossPerDay: 1000, capitalAllocationPct: 5, riskPerTradePct: 0.5, rewardPerTradePct: 1, trailStepPoints: 0, squareOffMinute: 910,
      },
    });
    const sIntent = await prisma.executionIntent.create({
      data: {
        profileId: sentinel.id, idempotencyKey: `sentinel-test:${RUN}`, status: 'SUBMITTED', agent: 'sentinel-test', symbol: 'NIFTY', side: 'BUY',
        optionType: 'CE', bias: 'bullish', contractSymbol: SENT_OPT, lots: 1, quantity: 10, productType: 'MIS', orderType: 'MARKET',
        stopPrice: 90, decidedAt: new Date(at.getTime() - 5 * 60_000),
      },
    });
    try {
      // Its order is linked to ITS decision; a second one has no link at all.
      await orders.placeOrder(accountId, { symbol: SENT_OPT, side: 'BUY', type: 'MARKET', quantity: 10, productType: 'MIS', placedByAgent: 'sentinel-test', executionIntentId: sIntent.id });
      await orders.placeOrder(accountId, { symbol: SENT_OPT, side: 'BUY', type: 'MARKET', quantity: 5, productType: 'MIS', placedByAgent: 'sentinel-test' });
      const before = await prisma.order.count({ where: { userId: accountId, instrument: { symbol: SENT_OPT } } });

      const later = new Date(at.getTime() + 2 * 60_000);
      simulatedNow = later;
      const restarted = new ZoneExecutionService(prisma, orders, marketPriceStub, new ExecutionAccountService(prisma), manager, control, leaderStub);
      await restarted.runZoneProfile(profileId, later);
      await zone.runZoneProfile(profileId, later);

      // The zone agent placed nothing on the contract, adopted nothing, and changed nothing.
      expect(await prisma.order.count({ where: { userId: accountId, instrument: { symbol: SENT_OPT } } })).toBe(before);
      expect(await prisma.order.count({ where: { userId: accountId, instrument: { symbol: SENT_OPT }, placedByAgent: ZONE_AGENT } })).toBe(0);
      const s2 = await prisma.executionIntent.findUnique({ where: { id: sIntent.id }, include: { position: true, outcome: true } });
      expect(s2!.status).toBe('SUBMITTED');
      expect(s2!.position).toBeNull();
      expect(s2!.outcome).toBeNull();
      expect((await prisma.position.findFirst({ where: { userId: accountId, instrument: { symbol: SENT_OPT } } }))!.quantity).toBe(15);
    } finally {
      // Hand the account back as it was, so Sentinel's own reconciler in later tests never sees these fixtures.
      await orders.exitPosition(accountId, (await prisma.instrument.findUnique({ where: { symbol: SENT_OPT } }))!.id, 'MIS').catch(() => undefined);
      await prisma.order.updateMany({ where: { executionIntentId: sIntent.id }, data: { executionIntentId: null } });
      await prisma.executionIntent.delete({ where: { id: sIntent.id } });
      await prisma.executionProfile.delete({ where: { id: sentinel.id } });
    }
  }, 60_000);

  it('opens nothing from the 15:10 square-off minute, and squares off every open MIS position then', async () => {
    const late = marketHours(15 * 60 + 10);
    simulatedNow = late;
    await seedRecord(LATE, 'bull', 52, 50, late);
    prices.set(LATE, 51);
    expect((await zone.runZoneProfile(profileId, late)).outcome).toBe('market-closed');
    expect(await prisma.executionIntent.count({ where: { profileId, symbol: LATE } })).toBe(0);

    const open = await prisma.executionPosition.findMany({ where: { profileId, state: 'OPEN' } });
    // Including the position recovery adopted (RAISE).
    expect(open.map((p) => p.symbol).sort()).toEqual([DUP, RAISE, RISK].sort());
    // The API was DOWN at 15:10 and comes back at 15:22: the first management
    // pass squares every MIS position off (the platform sweep is the 15:25 backstop).
    const squareOff = marketHours(15 * 60 + 22);
    simulatedNow = squareOff;
    await manager.manageAll(squareOff);
    await lifecycle.reconcile();
    for (const p of open) {
      const after = await prisma.executionPosition.findUnique({ where: { id: p.id } });
      expect(after!.exitReason).toBe('SQUARE_OFF');
      const oms = await prisma.position.findFirst({ where: { userId: accountId, instrumentId: p.instrumentId, productType: 'MIS' } });
      expect(oms!.quantity).toBe(0);
      const outcome = await prisma.executionOutcome.findUnique({ where: { intentId: p.intentId } });
      expect(outcome!.exitReason).toBe('SQUARE_OFF');
      expect(outcome!.result).not.toBe('OPEN');
    }
  }, 60_000);

  it('closes a position that outlived its MIS session at the first pass of the next session', async () => {
    // The next trading day (Tuesday), after Monday's positions were squared off.
    const day = 86_400_000;
    const at = new Date(marketHours(14 * 60 + 58).getTime() + day);
    simulatedNow = at;
    await seedRecord(CARRY, 'bull', 52, 50, at);
    prices.set(CARRY, 51);
    const opened = await zone.runZoneProfile(profileId, at);
    expect(opened.entries.find((e) => e.symbol === CARRY)?.outcome).toBe('executed');
    // The API is down from 14:59 to the next morning: nothing manages it.
    const nextMorning = new Date(marketHours(9 * 60 + 20).getTime() + 2 * day);
    simulatedNow = nextMorning;
    const pass = await zone.runZoneProfile(profileId, nextMorning);
    expect(pass.recovery.carried).toBe(1);
    await lifecycle.reconcile();
    const position = await prisma.executionPosition.findFirst({ where: { profileId, symbol: CARRY } });
    expect(position!.exitReason).toBe('SQUARE_OFF');
    expect(position!.exitDetail).toMatch(/^carried-over:/);
    // Recorded for the paper book: a carried-over ledger row on the trade's intent.
    await new Promise((r) => setTimeout(r, 200));
    const logged = await written(() => prisma.executionEvaluationLog.findFirst({ where: { profileId, checkId: 'carried-over', intentId: position!.intentId } }));
    expect(logged!.reason).toMatch(/still open in a later session/);
    const oms = await prisma.position.findFirst({ where: { userId: accountId, instrument: { symbol: CARRY } } });
    expect(oms!.quantity).toBe(0);
  }, 60_000);

  it('records every recovery in the paper book: adopted, unowned, carried overnight, on the trades they touched', async () => {
    const day = 86_400_000;
    const now = new Date(marketHours(12 * 60).getTime() + 2 * day);
    await new Promise((r) => setTimeout(r, 300)); // the ledger is written fire-and-forget
    // `marketHours()` jumps up to 7 days ahead and `+ 2 * day` reaches up to 9 days from today,
    // so a 7-day window drops rows created with real `new Date()` on Mondays/Tuesdays.
    const book = await new ZoneBookService(prisma, control, zone).book(14, now);
    const count = (id: string) => book.recovery.counts.find((c) => c.checkId === id)?.count ?? 0;
    expect(count('orphan-adopted')).toBeGreaterThanOrEqual(2); // RAISE, PART
    expect(count('orphan-unowned')).toBeGreaterThanOrEqual(2); // LINK, LOOSE
    expect(count('carried-over')).toBeGreaterThanOrEqual(1); // CARRY
    // Each event names what happened and where, newest first.
    const carried = book.recovery.events.find((e) => e.checkId === 'carried-over' && e.symbol === CARRY)!;
    expect(carried.label).toMatch(/squared off next session/);
    expect(carried.intentId).not.toBeNull();
    expect(book.recovery.events.some((e) => e.checkId === 'orphan-unowned' && e.symbol === LOOSE && e.intentId === null)).toBe(true);
    // The closed trades carry the flag, and the carried one its exit detail.
    const carry = book.closed.find((c) => c.symbol === CARRY)!;
    expect(carry.recovery).toContain('carried-over');
    expect(carry.exitDetail).toMatch(/^carried-over:/);
    expect(book.closed.find((c) => c.symbol === RAISE)!.recovery).toContain('orphan-adopted');
    expect(book.closed.find((c) => c.symbol === BULL)!.recovery).toEqual([]);
    // Recovery is not mixed into the refusals.
    expect(book.refusals.some((r) => r.checkId && ['orphan-adopted', 'orphan-unowned', 'carried-over'].includes(r.checkId))).toBe(false);
  }, 60_000);

  it('cannot rewrite the record a trade was taken on', async () => {
    const opened = await prisma.executionIntent.findFirst({ where: { profileId, symbol: BULL } });
    await expect(
      prisma.decisionRecord.update({ where: { id: opened!.decisionRecordId! }, data: { state: 'watching' } }),
    ).rejects.toThrow(/append-only/);
    expect(Prisma).toBeTruthy();
  }, 30_000);
});

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
