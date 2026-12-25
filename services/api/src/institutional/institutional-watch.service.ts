import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { INSTITUTIONAL_RULES_VERSION, type Bar } from '@startova/strategy-core';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';
import { StructureScanService } from '../workstation/structure-scan.service';
import { InstitutionalProofService } from './institutional-proof.service';
import { institutionalOn } from './switches';
import { watchedSetups, type WatchedSetup } from './watch';

export const INSTITUTIONAL_WATCH_JOB = 'institutional-watch';
/** One setup's readings at a time: the option chain shares the broker's limit with everybody else. */
const PROOF_MS = 4_000;
const KEEP_MS = 60 * 86_400_000;

export interface WatchStatus { at: number | null; candleAt: number | null; read: number; error: string | null; proofAt: number | null; waiting: number }

/**
 * Follows the seven steps on every stock and index the structure scan reads. It
 * uses the scan's own candles, so it costs no further call for prices, and it
 * runs in the process that scans. It opens nothing.
 */
@Injectable()
export class InstitutionalWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InstitutionalWatchService.name);
  private stop: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private readonly queue = new Map<string, { symbol: string; bars: Bar[]; block: { top: number; bottom: number } | null; since: Date }>();
  private lastPrune = 0;
  readonly status: WatchStatus = { at: null, candleAt: null, read: 0, error: null, proofAt: null, waiting: 0 };
  /** Told when a setup has just been returned to, so a trader need not wait for its next tick. */
  onReturned: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly scan: StructureScanService,
    private readonly proof: InstitutionalProofService,
    private readonly leader: LeaderElectionService,
  ) {}

  onModuleInit(): void {
    if (!institutionalOn()) return;
    this.leader.register(INSTITUTIONAL_WATCH_JOB);
    this.stop = this.scan.alsoRead((r) => this.read(r.symbol, r.closed, r.stock, r.marketOpen));
    this.timer = setInterval(() => void this.readProof(), PROOF_MS);
    this.timer.unref?.();
    this.logger.log(`institutional watcher on (${INSTITUTIONAL_RULES_VERSION})`);
  }
  onModuleDestroy(): void { this.stop?.(); if (this.timer) clearInterval(this.timer); this.timer = null; }

  /** One symbol's closed candles. Writes only what changed. */
  async read(symbol: string, bars: Bar[], stock: boolean, marketOpen: boolean): Promise<void> {
    const found = watchedSetups(symbol, bars), last = bars[bars.length - 1];
    if (!last) return;
    this.status.at = Date.now();
    if (this.status.candleAt !== last.t) { this.status.candleAt = last.t; this.status.read = 0; void this.prune(); }
    this.status.read += 1;
    if (found.length === 0) return;
    const rows = await this.prisma.institutionalSetup.findMany({ where: { setupKey: { in: found.map((f) => f.setupKey) } }, select: { id: true, setupKey: true, state: true, stepsDone: true, watchResult: true } });
    const known = new Map(rows.map((r) => [r.setupKey, r]));
    for (const f of found) {
      const before = known.get(f.setupKey);
      if (before && before.state === f.state && before.stepsDone === f.stepsDone && before.watchResult === f.watchResult) continue;
      const data = row(symbol, stock, f);
      const saved = await this.prisma.institutionalSetup.upsert({ where: { setupKey: f.setupKey }, create: data, update: data, select: { id: true } });
      if (before?.state === f.state) continue;
      // Readings are worth a call once a block waits for price or price is there, and only while the market moves.
      if (marketOpen && (f.state === 'waiting_return' || f.state === 'returned')) {
        this.queue.set(saved.id, { symbol, bars, block: f.levels.blockTop !== null && f.levels.blockBottom !== null ? { top: f.levels.blockTop, bottom: f.levels.blockBottom } : null, since: new Date(f.sweepAt) });
      }
      if (f.state === 'returned') this.onReturned?.();
    }
    this.status.waiting = this.queue.size;
  }

  private async readProof(): Promise<void> {
    if (this.busy) return;
    // The newest first: an old setup can wait, a return is happening now.
    const next = Array.from(this.queue.entries()).at(-1);
    if (!next) return;
    const [id, q] = next;
    this.busy = true;
    this.queue.delete(id);
    try {
      const proof = await this.proof.forSetup(q.symbol, q.block, q.since, q.bars);
      await this.prisma.institutionalSetup.update({ where: { id }, data: { proof: proof as unknown as Prisma.InputJsonValue } });
      this.status.proofAt = Date.now();
    } catch (err) {
      this.logger.warn(`${q.symbol}: readings not stored: ${(err as Error).message.split('\n')[0]}`);
    } finally { this.busy = false; this.status.waiting = this.queue.size; }
  }

  private async prune(): Promise<void> {
    if (Date.now() - this.lastPrune < 86_400_000) return;
    this.lastPrune = Date.now();
    await this.prisma.institutionalSetup.deleteMany({ where: { sweepAt: { lt: new Date(Date.now() - KEEP_MS) } } }).catch(() => undefined);
  }
}

const row = (symbol: string, stock: boolean, f: WatchedSetup) => ({
  setupKey: f.setupKey, symbol, kind: stock ? 'STOCK' : 'INDEX', side: f.side, ruleVersion: INSTITUTIONAL_RULES_VERSION, state: f.state, endedReason: f.endedReason,
  sweepAt: new Date(f.sweepAt), candleAt: new Date(f.candleAt), returnedAt: f.returnedAt === null ? null : new Date(f.returnedAt), stepsDone: f.stepsDone,
  steps: f.steps as unknown as Prisma.InputJsonValue, levels: f.levels as unknown as Prisma.InputJsonValue, biggerResult: f.biggerResult,
  watchResult: f.watchResult, watchR: f.watchR, watchPlan: f.watchPlan ? (f.watchPlan as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
});
