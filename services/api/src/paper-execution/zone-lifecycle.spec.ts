import { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
const PROFILE = `zone-lifecycle-${RUN}`;

/** TEST DATA prices by symbol; the stub serves them as live quotes. */
const prices = new Map<string, number>();
let simulatedNow = new Date();
let quoteAgeMs = 1_000;

class StubMarketPrice {
  constructor(private readonly prisma: PrismaService) {}
  async resolveInstrument(symbol: string) {
    return this.prisma.instrument.upsert({
      where: { symbol },
      create: {
        symbol, displayName: `${symbol} (TEST DATA)`, exchange: 'NSE', exchangeSegment: 'NSE_EQ', securityId: `test-${symbol}`,
        type: 'EQUITY', lotSize: 1, tickSize: 0.05, active: true,
      },
      update: { active: true },
    });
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
    return { quotedAt: new Date(simulatedNow.getTime() - 800), marketOpen: true, instruments: 4 };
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

describe.skipIf(!DATABASE_URL)('the zone agent lifecycle on the existing paper engine', () => {
  let prisma: PrismaService;
  let zone: ZoneExecutionService;
  let manager: PositionManagerService;
  let lifecycle: ExecutionLifecycleService;
  let control: ExecutionControlService;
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
    const orders = new OrderService(prisma, marketPrice, new DisciplineService(prisma));
    const calibration = new ExecutionCalibrationService(prisma);
    const journal = new ExecutionJournalService(prisma, calibration);
    lifecycle = new ExecutionLifecycleService(prisma, orders, journal);
    manager = new PositionManagerService(prisma, orders, marketPrice);
    control = new ExecutionControlService(prisma);
    const leader = { register: () => undefined, isLeader: () => true } as unknown as LeaderElectionService;
    zone = new ZoneExecutionService(prisma, orders, marketPrice, new ExecutionAccountService(prisma), manager, control, leader);

    // A SYSTEM_PAPER machine account (no password, no Google identity).
    const account = await prisma.user.create({ data: { email: `zone-lifecycle-${RUN.toLowerCase()}@agents.example.com`, country: 'IN' } });
    accountId = account.id;
    const profile = await prisma.executionProfile.create({
      data: {
        name: PROFILE, agent: ZONE_AGENT, symbol: 'NSE_FNO_STOCKS', accountUserId: accountId, accountScope: 'SYSTEM_PAPER',
        environment: 'PAPER', enabled: true, productType: 'MIS', orderType: 'MARKET', maxOpenPositions: 3, maxOrdersPerDay: 6,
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
    await prisma.structureZone.deleteMany({ where: { symbol: { in: [BULL, BEAR, STALE] } } });
    await prisma.structureSnapshot.deleteMany({ where: { symbol: { in: [BULL, BEAR, STALE] } } });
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
    const ledger = await prisma.executionEvaluationLog.findFirst({ where: { profileId, intentId: intent!.id } });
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
    const book = await new ZoneBookService(prisma, control, zone).book(1, marketHours(15 * 60));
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
      const ledger = await prisma.executionEvaluationLog.findFirst({ where: { profileId, symbol: STALE }, orderBy: { at: 'desc' } });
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
