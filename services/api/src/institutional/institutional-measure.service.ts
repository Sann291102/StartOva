import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { INSTITUTIONAL_RULES_VERSION } from '@startova/strategy-core';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';
import { closedCandles } from '../workstation/structure-engine';
import { StructureScanService } from '../workstation/structure-scan.service';
import { MarketIntelService } from '../workstation/market-intel.service';
import { structureUniverse } from '../workstation/market-intel';
import { Measurement, type MeasureReport } from './measure';
import { institutionalOn } from './switches';

export const INSTITUTIONAL_MEASURE_JOB = 'institutional-measure';
const TICK_MS = 5 * 60_000;
/** The broker's longest answer for 5-minute candles. */
const DAYS = 90;
const REPEAT_MS = 7 * 86_400_000;
const RETRY_MS = 60 * 60_000;
/** Fewer stocks than this share read is a broken source and no test. */
const MIN_READ = 0.6;
/** A pause between stocks, so the test never takes the broker's limit away from the live screens. */
const PAUSE_MS = 1_500;

export interface TestResult { passed: boolean; finishedAt: Date; symbols: number; read: number; report: MeasureReport }

/**
 * Tests the rules on the last 90 days of every F&O stock, with costs, once a week
 * while the market is closed. The newest finished test of the current rules
 * decides whether the institutional traders may trade in `measured` mode.
 */
@Injectable()
export class InstitutionalMeasureService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InstitutionalMeasureService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  /** Replaced in tests. */
  pause = (ms: number): Promise<unknown> => new Promise((r) => setTimeout(r, ms));

  constructor(private readonly prisma: PrismaService, private readonly leader: LeaderElectionService, private readonly scan: StructureScanService, private readonly market: MarketIntelService) {}

  onModuleInit(): void {
    if (!institutionalOn()) return;
    this.leader.register(INSTITUTIONAL_MEASURE_JOB);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async latest(): Promise<TestResult | null> {
    const r = await this.prisma.institutionalMeasurement.findFirst({ where: { ruleVersion: INSTITUTIONAL_RULES_VERSION, status: 'done' }, orderBy: { startedAt: 'desc' } });
    return r?.report && r.finishedAt ? { passed: r.passed === true, finishedAt: r.finishedAt, symbols: r.symbols, read: r.read, report: r.report as unknown as MeasureReport } : null;
  }
  async current(): Promise<{ status: string; startedAt: Date; read: number; symbols: number; error: string | null } | null> {
    return this.prisma.institutionalMeasurement.findFirst({ where: { ruleVersion: INSTITUTIONAL_RULES_VERSION }, orderBy: { startedAt: 'desc' }, select: { status: true, startedAt: true, read: true, symbols: true, error: true } });
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.running || !this.leader.isLeader(INSTITUTIONAL_MEASURE_JOB)) return;
    this.running = true;
    try {
      const last = await this.current(), age = last ? now - last.startedAt.getTime() : Infinity;
      // A run that this process did not finish was cut off by a restart.
      if (last?.status === 'done' ? age < REPEAT_MS : last && last.status === 'failed' && age < RETRY_MS) return;
      const feed = await this.market.feed();
      if (feed.marketOpen !== false) return;
      await this.run(structureUniverse(feed));
    } catch (err) {
      this.logger.warn(`test of the rules skipped: ${(err as Error).message.split('\n')[0]}`);
    } finally { this.running = false; }
  }

  async run(symbols: string[]): Promise<void> {
    if (symbols.length === 0) return;
    await this.prisma.institutionalMeasurement.updateMany({ where: { status: 'running' }, data: { status: 'failed', error: 'Cut off by a restart.', finishedAt: new Date() } });
    const { id } = await this.prisma.institutionalMeasurement.create({ data: { ruleVersion: INSTITUTIONAL_RULES_VERSION, status: 'running', symbols: symbols.length }, select: { id: true } });
    const fail = (error: string) => this.prisma.institutionalMeasurement.update({ where: { id }, data: { status: 'failed', error, finishedAt: new Date() } });
    this.logger.log(`testing the institutional rules on ${symbols.length} stocks`);
    try {
      const m = new Measurement();
      let read = 0;
      for (const symbol of symbols) {
        // The market opened meanwhile: live work comes first, and the test starts again after the close.
        if ((await this.market.feed()).marketOpen) { await fail('Stopped because the market opened.'); return; }
        const raw = await this.scan.fetchCandles(symbol, DAYS);
        if (raw === 'credential') { await fail('The market-data login has to be renewed.'); return; }
        const bars = raw && raw !== 'busy' ? closedCandles(raw, Date.now()) : [];
        if (bars.length > 0) { for (const _ of m.slices(symbol, bars)) await new Promise((r) => setImmediate(r)); read += 1; }
        if (read % 10 === 0) await this.prisma.institutionalMeasurement.update({ where: { id }, data: { read } });
        await this.pause(PAUSE_MS);
      }
      if (read < symbols.length * MIN_READ) { await fail(`Only ${read} of ${symbols.length} stocks had candles.`); return; }
      const report = m.report();
      await this.prisma.institutionalMeasurement.update({
        where: { id }, data: { status: 'done', read, passed: report.passed, fromDay: report.days?.from, toDay: report.days?.to, report: report as unknown as Prisma.InputJsonValue, finishedAt: new Date() },
      });
      this.logger.log(`institutional rules tested on ${read} stocks: ${report.all.trades} trades, ${report.passed ? 'passed' : 'not passed'}`);
    } catch (err) {
      await fail((err as Error).message.split('\n')[0].slice(0, 300));
      throw err;
    }
  }
}
