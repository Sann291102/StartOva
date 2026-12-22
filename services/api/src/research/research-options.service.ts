import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { marketDisplayEnabled } from '../workstation/market-intel.service';
import { available, unavailable, type ResearchSection } from './research.types';
import { decodeLadder, type LadderStrike } from './options-positioning';

/** Sessions of history returned with the latest snapshot. */
export const POSITIONING_HISTORY_SESSIONS = 30;

export interface PositioningSession {
  tradingDate: string;
  expiry: string;
  spot: number | null;
  pcrOi: number | null;
  pcrVolume: number | null;
  totalCallOi: number;
  totalPutOi: number;
  maxPain: number | null;
}

export interface ResearchOptionsPositioning {
  symbol: string;
  latest: PositioningSession & {
    chainAt: string;
    prevCallOi: number | null;
    prevPutOi: number | null;
    callVolume: number;
    putVolume: number;
    maxCallOiStrike: number | null;
    maxPutOiStrike: number | null;
    strikeCount: number;
    strikes: LadderStrike[];
  };
  /** Oldest first, the latest session included. */
  history: PositioningSession[];
  ruleVersion: string;
}

/**
 * `GET /research/:symbol/options`: the stored daily options positioning for one
 * symbol (Task 3D-2). Reads the database only; it never calls the bridge or
 * Dhan, so a page view costs nothing upstream.
 *
 * Shown only where derived market data may be displayed (`WORKSTATION_MARKET_DISPLAY`,
 * blueprint D14 / gate G2), the same switch as the Intelligence boards.
 */
@Injectable()
export class ResearchOptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async positioning(symbol: string): Promise<ResearchSection<ResearchOptionsPositioning>> {
    if (!marketDisplayEnabled()) {
      return unavailable('Options positioning is not shown on this deployment yet: display of data derived from the market feed is switched off.');
    }
    const rows = await this.prisma.optionPositioningSnapshot.findMany({
      where: { symbol },
      orderBy: { tradingDate: 'desc' },
      take: POSITIONING_HISTORY_SESSIONS,
    });
    if (rows.length === 0) {
      return unavailable(
        `No options positioning is stored for ${symbol}. It is read once a day after the NSE close, for the headline indices and F&O stocks; a symbol without listed options has none.`,
      );
    }
    const [l] = rows;
    const session = (r: (typeof rows)[number]): PositioningSession => ({
      tradingDate: r.tradingDate,
      expiry: r.expiry,
      spot: r.spot,
      pcrOi: r.pcrOi,
      pcrVolume: r.pcrVolume,
      totalCallOi: r.totalCallOi,
      totalPutOi: r.totalPutOi,
      maxPain: r.maxPain,
    });
    return available(
      {
        symbol,
        latest: {
          ...session(l),
          chainAt: l.chainAt.toISOString(),
          prevCallOi: l.prevCallOi,
          prevPutOi: l.prevPutOi,
          callVolume: l.callVolume,
          putVolume: l.putVolume,
          maxCallOiStrike: l.maxCallOiStrike,
          maxPutOiStrike: l.maxPutOiStrike,
          strikeCount: l.strikeCount,
          strikes: decodeLadder(l.strikes),
        },
        history: rows.map(session).reverse(),
        ruleVersion: l.ruleVersion,
      },
      { source: 'dhan', sourceTimestamp: l.chainAt.toISOString(), fetchedAt: l.chainAt.toISOString() },
    );
  }
}
