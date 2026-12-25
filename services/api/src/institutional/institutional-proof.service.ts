import { Injectable, Logger } from '@nestjs/common';
import type { Bar } from '@startova/strategy-core';
import { NseService } from '../nse/nse.service';
import { PrismaService } from '../prisma/prisma.service';
import { fiiDii, footprintAt, indicators, optionOi, participantOi, type ChainStrike, type ProofItem } from './proof';

const BRIDGE = () => (process.env.DHAN_LIVE_URL || 'http://localhost:4600').replace(/\/$/, '');
const TIMEOUT_MS = 10_000;
export interface Proof { at: string; items: ProofItem[] }

/** Fetches the readings beside a setup. A source that does not answer becomes "not available", never a guess. */
@Injectable()
export class InstitutionalProofService {
  private readonly logger = new Logger(InstitutionalProofService.name);
  constructor(private readonly prisma: PrismaService, private readonly nse: NseService) {}

  /** The figures of the whole market, published after the close. */
  async ofTheDay(): Promise<ProofItem[]> {
    const [flow, oi] = await Promise.all([this.nse.fiiDiiFlow().catch(() => null), this.nse.participantOi().catch(() => null)]);
    return [fiiDii(flow), participantOi(oi)];
  }

  async forSetup(symbol: string, block: { top: number; bottom: number } | null, since: Date, bars: readonly Bar[]): Promise<Proof> {
    const [day, chain, prints] = await Promise.all([this.ofTheDay(), this.chain(symbol), block ? this.prints(symbol, since) : Promise.resolve([])]);
    return { at: new Date().toISOString(), items: [...day, optionOi(chain), footprintAt(prints, block ?? { top: 0, bottom: 0 }), ...indicators(bars)] };
  }

  /** Recorded minutes since the sweep. Rows of the demo recorder are test data and never proof. */
  private prints(symbol: string, since: Date) {
    return this.prisma.footprintMinute.findMany({ where: { source: 'dhan', symbol, minute: { gte: since } }, select: { minute: true, levels: true }, orderBy: { minute: 'asc' }, take: 800 }).catch(() => []);
  }

  private async chain(symbol: string): Promise<{ spot: number | null; strikes: ChainStrike[]; at: string } | null> {
    try {
      const list = await this.json<{ expiries?: string[] }>(`/optionchain/expirylist?symbol=${encodeURIComponent(symbol)}`);
      const expiry = list?.expiries?.[0];
      if (!expiry) return null;
      const body = await this.json<{ spot?: number | null; strikes?: ChainStrike[] }>(`/optionchain?symbol=${encodeURIComponent(symbol)}&expiry=${encodeURIComponent(expiry)}`);
      return body && Array.isArray(body.strikes) ? { spot: typeof body.spot === 'number' ? body.spot : null, strikes: body.strikes, at: new Date().toISOString() } : null;
    } catch (err) {
      this.logger.debug(`${symbol}: chain not read: ${(err as Error).message}`);
      return null;
    }
  }

  private async json<T>(path: string): Promise<T | null> {
    const res = await fetch(`${BRIDGE()}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok ? ((await res.json()) as T) : null;
  }
}
