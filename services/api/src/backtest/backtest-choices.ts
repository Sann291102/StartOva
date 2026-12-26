import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SentinelBacktestClient } from './sentinel-backtest.client';

export interface StrategyChoice {
  id: string;
  name: string;
  /** Its rules read the hours of one session (opening range, VWAP, day pivots), so daily candles cannot hold it. */
  intradayOnly: boolean;
}
export interface StoredSpan { from: string; to: string; bars: number }
export interface NameChoice { symbol: string; name: string; index: boolean; day: StoredSpan | null; m15: StoredSpan | null }

const WITHIN_A_DAY = /^(orb_|cpr_|vwap_|price_above_vwap|price_beyond_vwap|session_range)/;
const TTL_MS = 5 * 60_000;

/**
 * What a customer can test: the teaching strategies, and the names and days whose candles are stored. The rules of
 * StartOva's own paper agents (`agentTradable`) are not on the list, and a run that names one is refused.
 */
@Injectable()
export class BacktestChoices {
  /** Of this process alone, safe to lose. */
  private known: { at: number; list: StrategyChoice[] } | null = null;
  private stored: { at: number; names: Promise<NameChoice[]> } | null = null;

  constructor(private readonly prisma: PrismaService, private readonly sentinel: SentinelBacktestClient) {}

  async strategies(): Promise<StrategyChoice[]> {
    if (this.known && Date.now() - this.known.at < TTL_MS) return this.known.list;
    const list = (await this.sentinel.strategies())
      .filter((s) => s.enabled !== false && s.agentTradable !== true && !s.id.startsWith('agent-'))
      .map((s) => ({ id: s.id, name: s.name, intradayOnly: (s.rules ?? []).some((r) => WITHIN_A_DAY.test(r)) }));
    this.known = { at: Date.now(), list };
    return list;
  }

  /** `null` is any teaching strategy; the replay leaves the agents out by itself. */
  async assertAllowed(strategyId: string | null | undefined, timeframe: string): Promise<void> {
    if (!strategyId) return;
    if (strategyId.startsWith('agent-')) throw new BadRequestException('There is no strategy with this name.');
    // Without the analysis service the run is queued as before, and says itself why it could not start.
    const known = (await this.strategies().catch(() => null))?.find((s) => s.id === strategyId);
    if (known?.intradayOnly && timeframe === '1d') throw new BadRequestException(`${known.name} reads the hours of a day, so it cannot be tested on daily candles.`);
  }

  /** Counts every stored candle, so all who ask within five minutes share one answer. */
  names(): Promise<NameChoice[]> {
    if (this.stored && Date.now() - this.stored.at < TTL_MS) return this.stored.names;
    const names = this.readNames();
    this.stored = { at: Date.now(), names };
    names.catch(() => { this.stored = null; });
    return names;
  }

  private async readNames(): Promise<NameChoice[]> {
    const rows = await this.prisma.$queryRaw<Array<{ symbol: string; name: string; type: string; timeframe: string; from: Date; to: Date; bars: bigint }>>`
      SELECT i."symbol", i."displayName" AS name, i."type"::text AS type, c."timeframe", MIN(c."bucketStart") AS "from", MAX(c."bucketStart") AS "to", COUNT(*) AS bars
      FROM "Candle" c JOIN "Instrument" i ON i."id" = c."instrumentId"
      WHERE c."source" = 'dhan' AND c."timeframe" IN ('1d', '15m') AND i."type"::text IN ('INDEX', 'EQUITY')
      GROUP BY i."symbol", i."displayName", i."type", c."timeframe"
      HAVING COUNT(*) >= 60`;
    const names = new Map<string, NameChoice>();
    for (const r of rows) {
      const one = names.get(r.symbol) ?? { symbol: r.symbol, name: r.name, index: r.type === 'INDEX', day: null, m15: null };
      one[r.timeframe === '1d' ? 'day' : 'm15'] = { from: r.from.toISOString().slice(0, 10), to: r.to.toISOString().slice(0, 10), bars: Number(r.bars) };
      names.set(r.symbol, one);
    }
    return [...names.values()].sort((a, b) => Number(b.index) - Number(a.index) || a.symbol.localeCompare(b.symbol));
  }
}
