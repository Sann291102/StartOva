import { Injectable } from '@nestjs/common';
import { OrderSide, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ATTRIBUTION_INCLUDE, attributionOf, type OrderRole, type OrderSource } from './order-attribution';
import { deriveEntryPrice, round2 } from './round-trip';

/** Re-exported from `round-trip.ts`, where the order book reads it too. */
export { deriveEntryPrice };

const MAX_PAGE_SIZE = 200;
const DEFAULT_PAGE_SIZE = 50;
/** A CSV export isn't paginated, but "unbounded" isn't a real option either —
 *  caps the query, doesn't cap what a user's real trade history can hold. */
const CSV_ROW_LIMIT = 10_000;

export type ClosedBy = 'you' | 'agent' | 'system';
export const CLOSED_BY: readonly ClosedBy[] = ['you', 'agent', 'system'];

/** The whole filtered list in one line, not only the page that is shown. */
export interface TradeHistorySummary {
  trades: number;
  won: number;
  lost: number;
  /** Sum of the rows' results, before charges: the same as the CSV adds up to. */
  result: number;
}

export interface TradeHistoryFilters {
  from?: Date;
  to?: Date;
  /** Exact symbol match — the dedicated "Symbol filter" the spec asks for,
   *  distinct from the free-text `search`. */
  symbol?: string;
  /** Free-text match over symbol or display name. */
  search?: string;
  /** Who closed it: the person, an agent, or StartOva at the end of the day. */
  closedBy?: ClosedBy;
  page?: number;
  pageSize?: number;
}

export interface TradeHistoryRow {
  id: string;
  /** The order that closed it: the chart asks for its setup by this. */
  orderId: string;
  instrumentId: string;
  symbol: string;
  displayName: string;
  /** The closing trade's own side — SELL closed a long, BUY closed a short. */
  side: OrderSide;
  productType: string;
  quantity: number;
  entryPrice: number;
  exitPrice: number;
  netPnl: number;
  charges: number;
  executedAt: string;
  /** Whether a person or a Sentinel agent closed this trade. */
  source: OrderSource;
  agent: string | null;
  role: OrderRole | null;
  exitReason: string | null;
  closedBySystem: string | null;
}

const TRADE_INCLUDE = {
  instrument: true,
  order: {
    select: {
      productType: true,
      executionIntentId: true,
      exitOfIntentId: true,
      placedByAgent: true,
      closedBySystem: true,
      ...ATTRIBUTION_INCLUDE,
    },
  },
} satisfies Prisma.TradeInclude;

type ClosingTrade = Prisma.TradeGetPayload<{ include: typeof TRADE_INCLUDE }>;

function pickAttribution(t: ClosingTrade) {
  const a = attributionOf({
    executionIntentId: t.order.executionIntentId,
    exitOfIntentId: t.order.exitOfIntentId,
    placedByAgent: t.order.placedByAgent,
    closedBySystem: t.order.closedBySystem,
    executionIntent: t.order.executionIntent,
    exitOfIntent: t.order.exitOfIntent,
  });
  return { source: a.source, agent: a.agent, role: a.role, exitReason: a.exitReason, closedBySystem: a.closedBySystem };
}


/**
 * Trade History as paired entry/exit round-trips. `Trade.realizedPnl` is
 * already correct per closing trade (set by `applyFill`) — the only missing
 * piece for an Entry/Exit row is the entry price at that close, and it's
 * recoverable algebraically (`deriveEntryPrice`) from fields already on the
 * row. Selecting `realizedPnl IS NOT NULL` is exactly "closing trades" by
 * existing design (PositionService's own `todaysRealizedPnl` relies on the
 * same convention) — one row per closing trade is one round-trip.
 */
@Injectable()
export class TradeHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  private buildWhere(userId: string, filters: TradeHistoryFilters): Prisma.TradeWhereInput {
    const where: Prisma.TradeWhereInput = { userId, realizedPnl: { not: null } };
    if (filters.from || filters.to) {
      where.executedAt = {
        ...(filters.from ? { gte: filters.from } : {}),
        ...(filters.to ? { lte: filters.to } : {}),
      };
    }
    // The same order of questions as `attributeOrder`: an agent's link or name first.
    const byAgent: Prisma.OrderWhereInput = { OR: [{ exitOfIntentId: { not: null } }, { executionIntentId: { not: null } }, { placedByAgent: { not: null } }] };
    if (filters.closedBy === 'agent') where.order = byAgent;
    else if (filters.closedBy) where.order = { NOT: byAgent, closedBySystem: filters.closedBy === 'system' ? { not: null } : null };
    if (filters.symbol) {
      where.instrument = { symbol: filters.symbol.toUpperCase() };
    } else if (filters.search) {
      where.instrument = {
        OR: [
          { symbol: { contains: filters.search, mode: 'insensitive' } },
          { displayName: { contains: filters.search, mode: 'insensitive' } },
        ],
      };
    }
    return where;
  }

  private toRow(t: ClosingTrade): TradeHistoryRow {
    const fillPrice = Number(t.fillPrice);
    const realizedPnl = Number(t.realizedPnl);
    // Falls back to the full fill quantity for pre-migration rows that
    // predate closedQuantity — exact for every non-flip trade (the vast
    // majority), and the best available number for old flip trades that
    // can't be re-derived without the lot data this column now captures.
    const closedQuantity = t.closedQuantity ?? t.quantity;
    const entryPrice = deriveEntryPrice(t.side, fillPrice, closedQuantity, realizedPnl);

    return {
      id: t.id,
      instrumentId: t.instrumentId,
      symbol: t.instrument.symbol,
      displayName: t.instrument.displayName,
      side: t.side,
      productType: t.order.productType,
      quantity: closedQuantity,
      entryPrice: round2(entryPrice),
      exitPrice: round2(fillPrice),
      orderId: t.orderId,
      netPnl: round2(realizedPnl),
      charges: round2(Number(t.charges)),
      executedAt: t.executedAt.toISOString(),
      ...pickAttribution(t),
    };
  }

  async list(userId: string, filters: TradeHistoryFilters): Promise<{ rows: TradeHistoryRow[]; total: number; summary: TradeHistorySummary }> {
    const where = this.buildWhere(userId, filters);
    const page = filters.page && filters.page > 0 ? Math.floor(filters.page) : 1;
    const pageSize = filters.pageSize && filters.pageSize > 0 ? Math.min(Math.floor(filters.pageSize), MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE;

    const [trades, sums, won, lost] = await Promise.all([
      this.prisma.trade.findMany({
        where,
        include: TRADE_INCLUDE,
        orderBy: { executedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.trade.aggregate({ where, _count: { _all: true }, _sum: { realizedPnl: true } }),
      this.prisma.trade.count({ where: { AND: [where, { realizedPnl: { gt: 0 } }] } }),
      this.prisma.trade.count({ where: { AND: [where, { realizedPnl: { lt: 0 } }] } }),
    ]);
    const total = sums._count._all;
    return { rows: trades.map((t) => this.toRow(t)), total, summary: { trades: total, won, lost, result: round2(Number(sums._sum.realizedPnl ?? 0)) } };
  }

  async exportCsv(userId: string, filters: Omit<TradeHistoryFilters, 'page' | 'pageSize'>): Promise<string> {
    const where = this.buildWhere(userId, filters);
    const trades = await this.prisma.trade.findMany({
      where,
      include: TRADE_INCLUDE,
      orderBy: { executedAt: 'desc' },
      take: CSV_ROW_LIMIT,
    });
    return toCsv(trades.map((t) => this.toRow(t)));
  }
}

/** Minimal RFC 4180 quoting — only fields that need it get wrapped, so the
 *  common case stays readable in a text editor. No CSV library needed for
 *  eight flat, already-sanitized numeric/string columns. */
function csvCell(value: string | number): string {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows: TradeHistoryRow[]): string {
  const header = ['Date & Time', 'Symbol', 'Side', 'Product', 'Quantity', 'Entry Price', 'Exit Price', 'Result before charges', 'Charges', 'Closed by'];
  const lines = rows.map((r) =>
    [r.executedAt, r.symbol, r.side, r.productType, r.quantity, r.entryPrice, r.exitPrice, r.netPnl, r.charges, r.source === 'AGENT' ? `Agent${r.exitReason ? ` (${r.exitReason})` : ''}` : r.closedBySystem ? (r.closedBySystem === 'EXPIRY' ? 'Expiry' : 'Square-off') : 'You'].map(csvCell).join(','),
  );
  return [header.join(','), ...lines].join('\r\n');
}
