import { Injectable } from '@nestjs/common';
import { ZONE_AGENT } from '../paper-execution/zone-execution';
import { PrismaService } from '../prisma/prisma.service';
import { CANDLE_MS } from '../workstation/structure-engine';
import { StructureScanService } from '../workstation/structure-scan.service';
import { ADMIN_CHART_REASON_TEXT, adminOverlays, chartTrades, type AdminChartReason } from './admin-chart';

/** Paper trades listed per symbol; the chart window is five sessions. */
const MAX_TRADES = 200;
/** When the bridge has no candles, trades from this far back are still listed. */
const NO_CANDLE_LOOKBACK_MS = 7 * 86_400_000;

/**
 * The admin chart view (M5 phase 2): one symbol's candles with every structure
 * overlay and price, and the zone agent's paper trades on it.
 *
 * Read-only: it writes nothing and places nothing. Candles come through the
 * structure scan's own bridge call (one URL builder, env-configured host).
 * Paper trades are read from the execution tables the Agent Paper Book reads.
 */
@Injectable()
export class AdminChartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scan: StructureScanService,
  ) {}

  async chart(symbol: string, now: Date = new Date()) {
    const raw = await this.scan.fetchCandles(symbol);
    const read = raw === null || raw === 'busy' ? ({ ok: false, reason: 'candles_unreachable' } as const)
      : raw === 'credential' ? ({ ok: false, reason: 'credential' } as const)
      : adminOverlays(raw, now.getTime());

    const from = read.ok ? new Date(read.overlays.candles[0].t) : new Date(now.getTime() - NO_CANDLE_LOOKBACK_MS);
    const trades = await this.trades(symbol, from);
    const base = { symbol, at: now.toISOString(), paperOnly: true as const, trades };
    if (!read.ok) {
      const reason: AdminChartReason = read.reason;
      return { status: 'unavailable' as const, reason, detail: ADMIN_CHART_REASON_TEXT[reason], ...base };
    }
    return { status: 'ok' as const, candleMs: CANDLE_MS, ...read.overlays, ...base };
  }

  private async trades(symbol: string, from: Date) {
    const profiles = await this.prisma.executionProfile.findMany({ where: { agent: ZONE_AGENT }, select: { id: true, name: true } });
    if (profiles.length === 0) return [];
    const names = new Map(profiles.map((p) => [p.id, p.name]));
    const rows = await this.prisma.executionIntent.findMany({
      // The (profileId, decidedAt) index bounds the scan; a day of slack keeps a
      // trade decided just before the first candle that was still open inside it.
      where: { profileId: { in: profiles.map((p) => p.id) }, symbol, decidedAt: { gte: new Date(from.getTime() - 86_400_000) } },
      select: {
        id: true, profileId: true, side: true, status: true, decidedAt: true, stopPrice: true, targetPrice: true,
        position: { select: { entryPrice: true, entryAt: true, stopPrice: true, targetPrice: true, state: true, exitReason: true } },
        outcome: { select: { entryPrice: true, exitPrice: true, entryAt: true, exitAt: true, result: true, realizedPnl: true, exitReason: true } },
      },
      orderBy: { decidedAt: 'desc' },
      take: MAX_TRADES,
    });
    return chartTrades(rows, (id) => names.get(id) ?? id);
  }
}
