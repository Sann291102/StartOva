import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { type Chain, type ChainRow, type Greeks } from '@startova/strategy-core';
import { istDateKey } from '@startova/market-data';
import { PrismaService } from '../prisma/prisma.service';
import { tradingDaysTo } from './quant-bots';

interface BridgeLeg { ltp: number; iv: number; delta: number | null; gamma: number | null; theta: number | null; vega: number | null }
interface BridgeChain { spot: number | null; resolvedExpiry?: string | null; strikes?: Array<{ strike: number; ce: BridgeLeg | null; pe: BridgeLeg | null }> }
export type NiftyChain = Chain & { expiry: string };

const bridge = () => (process.env.DHAN_LIVE_URL || 'http://localhost:4600').replace(/\/$/, '');
async function ask<T>(path: string): Promise<T> {
  const res = await fetch(`${bridge()}${path}`, { headers: { 'x-startova-caller': 'api' }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok) throw new ServiceUnavailableException('The price feed does not answer.');
  return (await res.json()) as T;
}
const price = (l: BridgeLeg | null) => (l && l.ltp > 0 ? l.ltp : null);
const greeks = (l: BridgeLeg | null): Greeks | null => (l && l.delta !== null && l.gamma !== null && l.theta !== null && l.vega !== null ? { delta: l.delta, gamma: l.gamma, theta: l.theta, vega: l.vega } : null);

/** What the bots look at: NIFTY's finished days, and its nearest weekly options that do not end today. */
@Injectable()
export class QuantMarketService {
  constructor(private readonly prisma: PrismaService) {}

  /** Finished daily closes, oldest first, up to and with `last`. Empty when `last` itself is missing, so nobody decides on an old day. */
  async closes(last: string): Promise<number[]> {
    const rows = await this.prisma.candle.findMany({ where: { instrument: { symbol: 'NIFTY' }, timeframe: '1d', source: 'dhan' }, orderBy: { bucketStart: 'desc' }, take: 300, select: { bucketStart: true, close: true } });
    const byDay = new Map<string, number>();
    // Older rows begin at midnight in India and newer ones at midnight in Greenwich. The date in India is right for both.
    for (const r of rows) { const d = istDateKey(r.bucketStart); if (d <= last && !byDay.has(d)) byDay.set(d, Number(r.close)); }
    return byDay.has(last) ? [...byDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, c]) => c) : [];
  }

  async chain(now: Date): Promise<NiftyChain | null> {
    const today = istDateKey(now);
    const { expiries } = await ask<{ expiries?: string[] }>('/optionchain/expirylist?symbol=NIFTY');
    const expiry = [...(expiries ?? [])].sort().find((e) => e > today);
    if (!expiry) return null;
    const c = await ask<BridgeChain>(`/optionchain?symbol=NIFTY&expiry=${expiry}`);
    // The feed may serve another series than the one asked for. Its prices say nothing about this one.
    if (!c.spot || c.resolvedExpiry !== expiry || !c.strikes?.length) return null;
    const rows: ChainRow[] = c.strikes.map((s) => ({ strike: s.strike, call: price(s.ce), put: price(s.pe), callIv: s.ce?.iv, putIv: s.pe?.iv, callGreeks: greeks(s.ce), putGreeks: greeks(s.pe) }));
    return { spot: c.spot, daysLeft: tradingDaysTo(today, expiry), rows, expiry };
  }
}
