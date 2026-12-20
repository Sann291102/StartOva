import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { chartEvents, type ChartEventsResponse } from './chart-events';
import { MarketIntelService } from './market-intel.service';
import { structureScanEnabled } from './structure-view';

/**
 * Milestone 5: the customer chart's markers for one symbol, from the latest
 * stored structure scan. One indexed read (StructureSnapshot by primary key);
 * no candles are fetched here, so a chart that polls never spends the Dhan
 * account's historical-data quota. Market-wide and the same for every caller.
 */
@Injectable()
export class ChartEventsService {
  private readonly logger = new Logger(ChartEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly market: MarketIntelService,
  ) {}

  async events(symbol: string, now: number = Date.now()): Promise<ChartEventsResponse> {
    const intel = await this.market.intel(new Date(now));
    // Same data-rights gate as the boards (G2).
    if (intel.status === 'disabled') return { status: 'unavailable', symbol, reason: 'display_not_permitted' };
    const marketOpen = intel.status === 'ok' ? intel.marketOpen : false;
    let snap = null;
    try {
      snap = await this.prisma.structureSnapshot.findUnique({
        where: { symbol },
        select: { ruleVersion: true, lastClosedAt: true, scannedAt: true, evidence: true },
      });
    } catch (err) {
      // Logged here, never returned: the browser gets a reason code only.
      this.logger.warn(`chart events: structure store unreadable (${(err as Error).message.split('\n')[0]})`);
    }
    return chartEvents(symbol, snap, { enabled: structureScanEnabled(), marketOpen, now });
  }
}
