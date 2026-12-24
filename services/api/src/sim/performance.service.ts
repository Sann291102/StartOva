import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { LeaderElectionService } from '../common/leader-election';
import { nonOverlapping } from '../common/non-overlapping';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService, type PortfolioSummary } from './portfolio.service';
import { buildDays, knownCloses, largestFallPct, moversOf, pctReturn, round2, tradeFigures, type DayTrade, type TradeFigures } from './performance-days';
import { isTradingDay, istDateKey, istMidnightUtc } from '../discipline/market-calendar';

const SWEEP_MS = 10 * 60_000; // EOD capture, not price-driven — coarse cadence is enough
/** Lease name — see common/leader-election.ts. */
const PERFORMANCE_SWEEP_JOB = 'performance-snapshot-sweep';
/** How far back "ALL" ever looks — a bound, not a silent one: past this,
 *  Performance simply doesn't have data for an account this old yet in the
 *  paper platform's lifetime. */
const ALL_RANGE_DAYS = 730;

export { pctReturn };

export type PortfolioValueRange = '1W' | '1M' | '3M' | '6M' | '1Y' | 'ALL';
export type MonthlyReturnsRange = '3M' | '6M' | '1Y';

export interface PortfolioValuePoint {
  dateKey: string;
  value: number;
}
export interface DailyPnlBar {
  dateKey: string;
  realizedPnl: number;
  unrealizedPnl: number;
  /** Charges paid that day — subtracted from `netPnl`, and surfaced so the
   *  bar can be reconciled against `realizedPnl`, which is gross. Same day
   *  figure as `DiaryEntry.charges`. */
  charges: number;
  /**
   * The bar's height: realized + unrealized, LESS the day's charges.
   *
   * Net because the Diary row for the same day already is — a derived day's
   * `closingValue - openingValue` is `realizedPnl - charges` — so a gross bar
   * put a different number on the chart than the table beneath it for the
   * very same date.
   *
   * Exact for a derived day (asserted in portfolio-reconciliation.spec.ts).
   * For a SNAPSHOT day it is still not the day's net-worth change, and
   * netting the charges does not make it so: `captureSnapshot` stores
   * `summary.unrealizedPnl`, the whole open stock of unrealized P&L at the
   * close, not the part that accrued that day. That is a separate defect in
   * the snapshot's own column, not in this arithmetic, and is left alone
   * here rather than papered over.
   */
  netPnl: number;
  /** What the account's value did since the bar before: a trade on a day without a
   *  bar (paper fills on a Saturday too) is in the next one, so the bars add up. */
  change: number;
}
export interface MonthlyReturnBar {
  month: string; // 'YYYY-MM'
  returnPct: number;
  pnl: number;
}
export interface PerformanceOverview extends TradeFigures {
  portfolioValue: number;
  prevClose: number;
  changeAmount: number;
  changePct: number;
  /** `PortfolioSummary.dailyPnl`, net of the day's charges — so it now moves
   *  in step with `changeAmount` (`netWorth - prevClose`), which has always
   *  been net. Gross, the two disagreed by the day's charges. */
  todaysPnl: number;
  overallPnl: number;
  /** Lifetime return: overallPnl as a percent of the wallet's starting
   *  capital — the spec's "Overall Return %". */
  overallReturnPct: number;
  investedAmount: number;
  availableBalance: number;
  unrealizedPnl: number;
  marginUsed: number;
  availableMargin: number;
  /** The deepest fall from an earlier high, in percent (0 or below). */
  largestFallPct: number;
}
export interface TodayPerformance {
  /** `PortfolioSummary.dailyPnl` — net of `todaysCharges` below, so this is
   *  not `todaysRealizedPnl + todaysUnrealizedPnl` and is not meant to be
   *  (that pair is gross, and `todaysUnrealizedPnl` is the whole open stock
   *  rather than the day's move). */
  todaysPnl: number;
  todaysReturnPct: number;
  todaysTrades: number;
  /** Gross, as the trade history prints it — `todaysCharges` is the
   *  companion column, not a deduction already made here. */
  todaysRealizedPnl: number;
  todaysUnrealizedPnl: number;
  /** What `todaysPnl` has netted. Read from this day's trades through
   *  `dayTradeAggregate`, whose window is `dayBoundsUtc(istDateKey())`;
   *  `summary.todaysCharges` asks the same question through
   *  `startOfIstDay()`. Those are the same instant — two derivations of IST
   *  midnight that now agree exactly, since `istOffsetMs` stopped folding
   *  the current millisecond into its offset (see ist-time.util.ts). */
  todaysCharges: number;
  topGainer: { symbol: string; pnl: number } | null;
  topLoser: { symbol: string; pnl: number } | null;
}
export interface DiaryEntry {
  dateKey: string;
  openingValue: number;
  closingValue: number;
  dailyReturnPct: number;
  realizedPnl: number;
  unrealizedPnl: number;
  /** Always 0 — this paper wallet has no deposit/withdraw feature (see
   *  PerformanceService docstring). Surfaced rather than omitted so the UI's
   *  column has a real, honest value instead of a gap. */
  fundsInOut: number;
  tradesCount: number;
  winCount: number;
  lossCount: number;
  charges: number;
  bestPerformer: { symbol: string; pnl: number } | null;
  worstPerformer: { symbol: string; pnl: number } | null;
  /** Real snapshot for a captured EOD day; a derived best-effort read for
   *  any day before this feature existed (see the class docstring) — the
   *  UI should be able to tell the two apart. */
  source: 'snapshot' | 'derived';
}

/**
 * Performance charts and the Performance Diary — a hybrid of a real EOD
 * snapshot table (`PortfolioSnapshot`, captured once daily after session
 * close by the sweep below) and on-read derivation for any day that predates
 * this feature or fell in a gap. Two things this hybrid can and can't do,
 * stated plainly rather than glossed over:
 *
 *  - A CAPTURED day's `unrealizedPnl`/`closingValue` are live numbers frozen
 *    at (or shortly after) that day's real close — `PortfolioService.summary()`
 *    read right when the sweep fires.
 *  - A DERIVED day (no snapshot row) can only reconstruct the REALIZED side
 *    from the Trade log — there is no historical price data anywhere in this
 *    platform to know what an open position was worth at a past day's close,
 *    so a derived day's `unrealizedPnl` is always 0. `DiaryEntry.source`
 *    tells the UI which kind of day it's looking at rather than silently
 *    blending an approximation into a real number.
 *
 * "Today" is a special case handled entirely separately (`today()` below) —
 * always live from `PortfolioService.summary()`, never from a snapshot, so
 * the current trading day is never a day behind.
 */
@Injectable()
export class PerformanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PerformanceService.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly portfolio: PortfolioService,
    private readonly leader: LeaderElectionService,
  ) {}

  onModuleInit(): void {
    this.leader.register(PERFORMANCE_SWEEP_JOB);
    this.timer = setInterval(nonOverlapping(() => this.sweepOnce()), SWEEP_MS);
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Captures today's snapshot, once, for every user with a paper wallet —
   *  a no-op for a user whose today's row already exists (upsert), and a
   *  no-op entirely on a non-trading day (nothing closed to capture). */
  private async sweepOnce(): Promise<void> {
    // Snapshot capture is an upsert, so a duplicate run is not corrupting — but
    // it is a full scan over every user with a wallet, and N replicas doing it
    // simultaneously is N× that load on the database for zero extra output.
    if (!this.leader.isLeader(PERFORMANCE_SWEEP_JOB)) return;
    if (!isTradingDay()) return;
    let userIds: string[];
    try {
      userIds = (await this.prisma.paperWallet.findMany({ select: { userId: true } })).map((w) => w.userId);
    } catch (err) {
      this.logger.error('sweep: failed to load wallets', err as Error);
      return;
    }
    for (const userId of userIds) {
      try {
        await this.captureSnapshot(userId);
      } catch (err) {
        this.logger.error(`sweep: failed to capture snapshot for ${userId}`, err as Error);
      }
    }
  }

  /** Captures `dateKey` (default today) from LIVE current state — correct
   *  precisely because this only ever runs for the current or just-closed
   *  session, never backdated (see the class docstring on why a past day
   *  can't be captured this way). Upsert, so re-running mid-day just
   *  refreshes today's row rather than erroring or duplicating. */
  async captureSnapshot(userId: string, dateKey: string = istDateKey()): Promise<void> {
    const [summary, dayAgg] = await Promise.all([this.portfolio.summary(userId), this.dayTradeAggregate(userId, dateKey)]);
    const openingValue = await this.openingValueFor(userId, dateKey, summary.netWorth - summary.dailyPnl);

    await this.prisma.portfolioSnapshot.upsert({
      where: { userId_dateKey: { userId, dateKey } },
      create: {
        userId,
        dateKey,
        openingValue,
        closingValue: summary.netWorth,
        cashBalance: summary.availableBalance,
        holdingsValue: summary.holdingsValue,
        positionsValue: summary.positionValue,
        marginUsed: summary.marginUsed,
        realizedPnl: dayAgg.realizedPnl,
        unrealizedPnl: summary.unrealizedPnl,
        charges: dayAgg.charges,
        tradesCount: dayAgg.tradesCount,
        winCount: dayAgg.winCount,
        lossCount: dayAgg.lossCount,
      },
      update: {
        closingValue: summary.netWorth,
        cashBalance: summary.availableBalance,
        holdingsValue: summary.holdingsValue,
        positionsValue: summary.positionValue,
        marginUsed: summary.marginUsed,
        realizedPnl: dayAgg.realizedPnl,
        unrealizedPnl: summary.unrealizedPnl,
        charges: dayAgg.charges,
        tradesCount: dayAgg.tradesCount,
        winCount: dayAgg.winCount,
        lossCount: dayAgg.lossCount,
      },
    });
  }

  /**
   * The account's reset epoch (see PaperWallet.resetAt) and the IST day it falls
   * on, or nulls if it has never been reset. Everything below counts from here:
   * a reset restores the capital but keeps the trade rows, so without this
   * boundary the pre-reset losses would still be subtracted from the new balance.
   */
  private async epochOf(userId: string): Promise<{ at: Date | null; dayKey: string | null }> {
    const wallet = await this.prisma.paperWallet.findUnique({ where: { userId }, select: { resetAt: true } });
    const at = wallet?.resetAt ?? null;
    return { at, dayKey: at ? istDateKey(at) : null };
  }

  /** The previous trading day's captured closingValue, or — if none exists
   *  yet (first-ever snapshot) — netWorth minus today's own dailyPnl, i.e.
   *  today's opening mark. Best-effort by construction: there is nothing
   *  more authoritative to open a brand-new account's history from.
   *
   *  That fallback got closer when `dailyPnl` started netting the day's
   *  charges and counting the settled holdings' day move — it had been
   *  understating the opening mark by both. Exact now for any day on which
   *  no settled holding was sold; see `today()`, where the same expression
   *  is used, for the one term still outside it. */
  private async openingValueFor(userId: string, dateKey: string, fallback: number): Promise<number> {
    const { dayKey: epochDay } = await this.epochOf(userId);
    const prior = await this.prisma.portfolioSnapshot.findFirst({
      // Snapshots on or before the reset day describe the old account.
      where: { userId, dateKey: { lt: dateKey, ...(epochDay ? { gt: epochDay } : {}) } },
      orderBy: { dateKey: 'desc' },
    });
    return prior ? Number(prior.closingValue) : round2(fallback);
  }

  private async dayTradeAggregate(
    userId: string,
    dateKey: string,
  ): Promise<{ realizedPnl: number; charges: number; tradesCount: number; winCount: number; lossCount: number }> {
    const { start, end } = dayBoundsUtc(dateKey);
    const { at: epoch } = await this.epochOf(userId);
    const from = epoch && epoch > start ? epoch : start;
    const trades = await this.prisma.trade.findMany({ where: { userId, executedAt: { gte: from, lt: end } } });
    const closing = trades.filter((t) => t.realizedPnl != null);
    return {
      realizedPnl: round2(closing.reduce((a, t) => a + Number(t.realizedPnl), 0)),
      charges: round2(trades.reduce((a, t) => a + Number(t.charges), 0)),
      tradesCount: trades.length,
      winCount: closing.filter((t) => Number(t.realizedPnl) > 0).length,
      lossCount: closing.filter((t) => Number(t.realizedPnl) < 0).length,
    };
  }

  /** Every trade since the last reset, once, with what the days need of it. */
  private async tradesSince(userId: string, epoch: Date | null): Promise<DayTrade[]> {
    const rows = await this.prisma.trade.findMany({
      where: { userId, ...(epoch ? { executedAt: { gte: epoch } } : {}) },
      select: { executedAt: true, realizedPnl: true, charges: true, instrument: { select: { symbol: true } } },
      orderBy: { executedAt: 'asc' },
    });
    return rows.map((t) => ({ executedAt: t.executedAt, realizedPnl: t.realizedPnl == null ? null : Number(t.realizedPnl), charges: Number(t.charges), symbol: t.instrument.symbol }));
  }

  /** The days of a range, oldest first, from two reads whatever the range. */
  private async history(userId: string, range: PortfolioValueRange | MonthlyReturnsRange, known?: PortfolioSummary): Promise<{ startingBalance: number; trades: DayTrade[]; days: DiaryEntry[] }> {
    const wallet = await this.prisma.paperWallet.findUnique({ where: { userId }, select: { startingBalance: true, resetAt: true } });
    const startingBalance = wallet ? Number(wallet.startingBalance) : 0;
    const epoch = wallet?.resetAt ?? null;
    const epochDay = epoch ? istDateKey(epoch) : null;
    const trades = await this.tradesSince(userId, epoch);
    // After a reset the history starts at the reset day even before the first
    // new trade, so charts begin at the restored balance, not the old account.
    const firstDay = trades.length ? istDateKey(trades[0].executedAt) : null;
    const earliest = epochDay ? (firstDay && firstDay > epochDay ? firstDay : epochDay) : (firstDay ?? istDateKey());
    const keys = this.tradingDayKeys(range, earliest);
    const captured = keys.length
      ? await this.prisma.portfolioSnapshot.findMany({
          where: { userId, dateKey: { gte: keys[0], lte: keys[keys.length - 1] } },
          select: { dateKey: true, openingValue: true, closingValue: true, realizedPnl: true, unrealizedPnl: true, charges: true, tradesCount: true, winCount: true, lossCount: true },
        })
      : [];
    const days = buildDays(
      keys,
      startingBalance,
      trades,
      captured.map((c) => ({ ...c, openingValue: Number(c.openingValue), closingValue: Number(c.closingValue), realizedPnl: Number(c.realizedPnl), unrealizedPnl: Number(c.unrealizedPnl), charges: Number(c.charges) })),
      epochDay,
    );
    // The close of today is written once, soon after the session. Until midnight the
    // account can still move, so today is always what the account is worth now.
    const last = days[days.length - 1];
    if (last?.dateKey === istDateKey()) {
      const now = known ?? (await this.portfolio.summary(userId));
      const today = trades.filter((t) => istDateKey(t.executedAt) === last.dateKey);
      const openingValue = round2(now.netWorth - now.dailyPnl);
      days[days.length - 1] = {
        ...last,
        openingValue,
        closingValue: now.netWorth,
        dailyReturnPct: pctReturn(openingValue, now.netWorth),
        realizedPnl: now.todaysRealizedPnl,
        unrealizedPnl: now.unrealizedPnl,
        charges: now.todaysCharges,
        tradesCount: today.length,
        winCount: today.filter((t) => (t.realizedPnl ?? 0) > 0).length,
        lossCount: today.filter((t) => (t.realizedPnl ?? 0) < 0).length,
        source: 'snapshot',
      };
    }
    return { startingBalance, trades, days };
  }

  async overview(userId: string): Promise<PerformanceOverview> {
    const { dayKey: epochDay } = await this.epochOf(userId);
    const summary = await this.portfolio.summary(userId);
    const [prevSnapshot, past] = await Promise.all([
      this.prisma.portfolioSnapshot.findFirst({
        where: { userId, dateKey: { lt: istDateKey(), ...(epochDay ? { gt: epochDay } : {}) } },
        orderBy: { dateKey: 'desc' },
      }),
      this.history(userId, 'ALL', summary),
    ]);
    const prevClose = prevSnapshot ? Number(prevSnapshot.closingValue) : summary.startingBalance;
    const changeAmount = round2(summary.netWorth - prevClose);

    return {
      portfolioValue: summary.netWorth,
      prevClose,
      changeAmount,
      changePct: pctReturn(prevClose, summary.netWorth),
      todaysPnl: summary.dailyPnl,
      overallPnl: summary.overallPnl,
      overallReturnPct: pctReturn(summary.startingBalance, summary.netWorth),
      investedAmount: summary.investedAmount,
      availableBalance: summary.availableBalance,
      unrealizedPnl: summary.unrealizedPnl,
      marginUsed: summary.marginUsed,
      availableMargin: summary.availableMargin,
      ...tradeFigures(past.trades.flatMap((t) => (t.realizedPnl === null ? [] : [t.realizedPnl]))),
      // The live value is the last point: a fall that is going on counts too.
      largestFallPct: largestFallPct(past.startingBalance, [...knownCloses(past.days), summary.netWorth]),
    };
  }

  /** Always live — see class docstring. Never reads PortfolioSnapshot. */
  async today(userId: string): Promise<TodayPerformance> {
    const summary = await this.portfolio.summary(userId);
    const dateKey = istDateKey();
    const dayAgg = await this.dayTradeAggregate(userId, dateKey);
    const movers = await this.moversToday(userId, dateKey);
    // `dailyPnl` now nets the day's charges AND carries the settled
    // holdings' own move, so both terms that used to be missing from this
    // subtraction are in it: gross, it sat a day's charges below the real
    // opening mark, and holdings-blind, it missed their day change too.
    //
    // One term is still outside it — a holding SOLD today contributes its
    // whole multi-day gain rather than the part earned today, because
    // nothing records what it was worth at the session open. See
    // `PortfolioSummary.dailyPnl`. So: much closer than it was, not exact,
    // and exact for any day no settled holding was sold.
    const openingValue = round2(summary.netWorth - summary.dailyPnl);

    return {
      todaysPnl: summary.dailyPnl,
      todaysReturnPct: pctReturn(openingValue, summary.netWorth),
      todaysTrades: dayAgg.tradesCount,
      todaysRealizedPnl: dayAgg.realizedPnl,
      todaysUnrealizedPnl: round2(summary.unrealizedPnl),
      todaysCharges: dayAgg.charges,
      topGainer: movers.best && movers.best.pnl > 0 ? movers.best : null,
      topLoser: movers.worst && movers.worst.pnl < 0 ? movers.worst : null,
    };
  }

  /**
   * Trading-day keys covering `range`, newest first, bounded by
   * `earliestDateKey` (the account's first trade, or today if there is
   * none) and by `ALL_RANGE_DAYS` — a stated bound, not a silent one.
   */
  private tradingDayKeys(range: PortfolioValueRange | MonthlyReturnsRange, earliestDateKey: string): string[] {
    const spanDays = { '1W': 7, '1M': 31, '3M': 93, '6M': 186, '1Y': 366, ALL: ALL_RANGE_DAYS }[range];
    const keys: string[] = [];
    const cursor = new Date();
    for (let i = 0; i < spanDays; i++) {
      const key = istDateKey(cursor);
      if (key < earliestDateKey) break;
      if (isTradingDay(cursor)) keys.push(key);
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    return keys.reverse();
  }

  private async moversToday(userId: string, dateKey: string) {
    const { start, end } = dayBoundsUtc(dateKey);
    const { at: epoch } = await this.epochOf(userId);
    const closing = await this.prisma.trade.findMany({
      where: { userId, executedAt: { gte: epoch && epoch > start ? epoch : start, lt: end }, realizedPnl: { not: null } },
      select: { executedAt: true, realizedPnl: true, charges: true, instrument: { select: { symbol: true } } },
    });
    return moversOf(closing.map((t) => ({ executedAt: t.executedAt, realizedPnl: Number(t.realizedPnl), charges: Number(t.charges), symbol: t.instrument.symbol })));
  }

  async portfolioValueSeries(userId: string, range: PortfolioValueRange): Promise<PortfolioValuePoint[]> {
    const { days: entries } = await this.history(userId, range);
    return entries.map((e) => ({ dateKey: e.dateKey, value: e.closingValue }));
  }

  async dailyPnl(userId: string, range: PortfolioValueRange): Promise<DailyPnlBar[]> {
    const { days: entries } = await this.history(userId, range);
    return entries.map((e, i) => ({
      dateKey: e.dateKey,
      realizedPnl: e.realizedPnl,
      unrealizedPnl: e.unrealizedPnl,
      charges: e.charges,
      netPnl: round2(e.realizedPnl + e.unrealizedPnl - e.charges),
      change: round2(e.closingValue - (i ? entries[i - 1].closingValue : e.openingValue)),
    }));
  }

  async monthlyReturns(userId: string, range: MonthlyReturnsRange): Promise<MonthlyReturnBar[]> {
    const { days: entries } = await this.history(userId, range);

    const byMonth = new Map<string, DiaryEntry[]>();
    for (const e of entries) {
      const month = e.dateKey.slice(0, 7);
      byMonth.set(month, [...(byMonth.get(month) ?? []), e]);
    }
    return [...byMonth.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, days]) => {
        const open = days[0].openingValue;
        const close = days[days.length - 1].closingValue;
        return { month, returnPct: pctReturn(open, close), pnl: round2(close - open) };
      });
  }

  async diary(userId: string, page: number, pageSize: number): Promise<{ rows: DiaryEntry[]; total: number }> {
    const { days } = await this.history(userId, 'ALL');
    const all = days.reverse(); // newest first
    const total = all.length;
    const page_ = page > 0 ? Math.floor(page) : 1;
    const size = pageSize > 0 ? Math.min(Math.floor(pageSize), 200) : 30;
    const rows = all.slice((page_ - 1) * size, (page_ - 1) * size + size);
    return { rows, total };
  }
}

/** [start, end) UTC instants bracketing the IST calendar day `dateKey`. */
function dayBoundsUtc(dateKey: string): { start: Date; end: Date } {
  const start = istMidnightUtc(dateKey);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}
