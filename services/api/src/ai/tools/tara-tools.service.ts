import { Injectable, Logger, Optional } from '@nestjs/common';
import { DefaultToolRegistry, type ToolSpec } from '@startova/ai-core';
import { marketStatusAt } from '@startova/market-data';
import { EntitlementsService } from '../../entitlements/entitlements.service';
import { FootprintService } from '../../footprint/footprint.service';
import { MarketDataService } from '../../market-data/market-data.service';
import { NewsService } from '../../news/news.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ResearchService } from '../../research/research.service';
import { MarketPriceService } from '../../sim/market-price.service';
import { MarketIntelService, marketDisplayEnabled } from '../../workstation/market-intel.service';
import { AGENTS_TEXT } from '../../workstation/intelligence-access';
import { IntelligenceAccessService } from '../../workstation/intelligence-access.service';
import { WorkstationService } from '../../workstation/workstation.service';
import { CHECK_AGENT } from '../../workstation/pipeline-run';
import type { ChartReading } from '../context/chart-reading';
import { HybridKnowledgeService, type KnowledgeKind } from '../knowledge/hybrid-knowledge.service';
import { agentObservations, askBridge, drawingMetadata, marketStructure, ownDecisions, quantContext } from './context-tools';
import { DRAWABLE, drawAction } from './draw-tools';
import {
  ALLOWED_UI_LAYOUTS,
  ALLOWED_UI_PANELS,
  ALLOWED_UI_ROUTES,
  ALLOWED_UI_THEMES,
  ALLOWED_UI_TIMEFRAMES,
  SAFE_SYMBOL_RE,
  TOOL_TIMEOUT_MS,
  normalizeSymbolList,
  okEnvelope,
  unavailableEnvelope,
  withTimeout,
  type RequestedUiAction,
  type ToolEnvelope,
  type ToolFreshness,
  type ToolTraceEntry,
} from './tool-envelope';

export interface ToolRunContext {
  userId: string;
  pageContext?: {
    route?: string;
    symbol?: string;
    timeframe?: string;
    panel?: string;
    indicators?: string[];
    chart?: ChartReading;
  };
  /** Populated in-request when `execute_ui_action` validates a safe UI command. */
  requestedActions: RequestedUiAction[];
  /** Audit trail collected per turn and persisted inside `AiMessage.provenance.toolTraces`. */
  traces: ToolTraceEntry[];
}

const CANDLE_TIMEFRAMES = new Set(['1m', '5m', '15m', '1h', '1d']);
const SAFE_FOOTPRINT_KEY_RE = /^(NSE|BSE|NSE_FNO|BSE_FNO):[A-Z0-9&._-]{1,60}$/;
const FOOTPRINT_TFS = new Set([1, 5, 15, 60]);
const COMPARE_WINDOWS_DAYS: Record<string, number> = {
  '1d': 2,
  '5d': 7,
  '1m': 32,
  '3m': 95,
};

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function projectSafeChecks(raw: unknown): Array<{ key: string; label: string; result: string; detail: string }> {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object' && !Array.isArray(c)))
    .slice(0, 12)
    .map((c) => ({
      key: typeof c.key === 'string' ? c.key.slice(0, 48) : '',
      label: typeof c.label === 'string' ? c.label.slice(0, 96) : '',
      result: typeof c.result === 'string' ? c.result.slice(0, 24) : 'not_assessed',
      detail: typeof c.detail === 'string' ? c.detail.slice(0, 180) : '',
    }));
}

/** Deterministic EMA over closing prices (returns null if insufficient bars). */
export function computeEma(closes: number[], period: number): number | null {
  if (closes.length < period) return null;
  const k = 2 / (period + 1);
  let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < closes.length; i++) {
    ema = closes[i]! * k + ema * (1 - k);
  }
  return round2(ema);
}

/** Deterministic Wilder-style simple RSI(14). */
export function computeRsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const delta = closes[i]! - closes[i - 1]!;
    if (delta > 0) gains += delta;
    else losses -= delta;
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return round2(100 - 100 / (1 + rs));
}

/** Deterministic ATR(14) over OHLC bars. */
export function computeAtr(
  bars: Array<{ high: number; low: number; close: number }>,
  period = 14,
): number | null {
  if (bars.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = bars.length - period; i < bars.length; i++) {
    const cur = bars[i]!;
    const prevClose = bars[i - 1]!.close;
    trs.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prevClose), Math.abs(cur.low - prevClose)));
  }
  return round2(trs.reduce((a, b) => a + b, 0) / trs.length);
}

/** Deterministic option-chain summary (PCR, max pain, top OI strikes). */
export function summarizeOptionChain(rows: Array<Record<string, unknown>>) {
  let totalCallOi = 0;
  let totalPutOi = 0;
  const strikes: Array<{ strike: number; callOi: number; putOi: number; callIv: number | null; putIv: number | null }> = [];

  for (const r of rows.slice(0, 500)) {
    const strike = Number(r.strike ?? r.strikePrice);
    if (!Number.isFinite(strike) || strike <= 0) continue;
    const callOi = Number(r.callOi ?? r.ceOi ?? (r.ce as Record<string, unknown> | undefined)?.oi ?? 0);
    const putOi = Number(r.putOi ?? r.peOi ?? (r.pe as Record<string, unknown> | undefined)?.oi ?? 0);
    const callIvRaw = r.callIv ?? r.ceIv ?? (r.ce as Record<string, unknown> | undefined)?.iv;
    const putIvRaw = r.putIv ?? r.peIv ?? (r.pe as Record<string, unknown> | undefined)?.iv;
    const safeCallOi = Number.isFinite(callOi) && callOi >= 0 ? callOi : 0;
    const safePutOi = Number.isFinite(putOi) && putOi >= 0 ? putOi : 0;
    totalCallOi += safeCallOi;
    totalPutOi += safePutOi;
    strikes.push({
      strike,
      callOi: safeCallOi,
      putOi: safePutOi,
      callIv: typeof callIvRaw === 'number' && Number.isFinite(callIvRaw) ? round2(callIvRaw) : null,
      putIv: typeof putIvRaw === 'number' && Number.isFinite(putIvRaw) ? round2(putIvRaw) : null,
    });
  }

  if (strikes.length === 0) return null;

  let maxPain: number | null = null;
  let minLoss = Number.POSITIVE_INFINITY;
  for (const candidate of strikes) {
    let loss = 0;
    for (const s of strikes) {
      if (candidate.strike > s.strike) loss += (candidate.strike - s.strike) * s.callOi;
      if (candidate.strike < s.strike) loss += (s.strike - candidate.strike) * s.putOi;
    }
    if (loss < minLoss) {
      minLoss = loss;
      maxPain = candidate.strike;
    }
  }

  const topCalls = [...strikes].sort((a, b) => b.callOi - a.callOi).slice(0, 3).map((s) => ({ strike: s.strike, oi: s.callOi }));
  const topPuts = [...strikes].sort((a, b) => b.putOi - a.putOi).slice(0, 3).map((s) => ({ strike: s.strike, oi: s.putOi }));

  return {
    strikeCount: strikes.length,
    totalCallOi,
    totalPutOi,
    pcr: totalCallOi > 0 ? round2(totalPutOi / totalCallOi) : null,
    maxPain,
    topCalls,
    topPuts,
  };
}

/** Validate one UI action requested by the model. Returns null if disallowed. */
export function validateRequestedUiAction(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  const type = typeof a.type === 'string' ? a.type : '';

  switch (type) {
    case 'navigate': {
      if (typeof a.href !== 'string' || a.href.length > 128) return null;
      const base = a.href.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
      // Strip arbitrary query strings and fragments so model-supplied parameters never propagate.
      return ALLOWED_UI_ROUTES.has(base) ? { type: 'navigate', href: base } : null;
    }
    case 'setTheme':
      return typeof a.theme === 'string' && ALLOWED_UI_THEMES.has(a.theme)
        ? { type: 'setTheme', theme: a.theme }
        : null;
    case 'chartTimeframe':
      return typeof a.timeframe === 'string' && ALLOWED_UI_TIMEFRAMES.has(a.timeframe)
        ? { type: 'chartTimeframe', timeframe: a.timeframe }
        : null;
    case 'applyLayout':
      return typeof a.layoutId === 'string' && ALLOWED_UI_LAYOUTS.has(a.layoutId)
        ? { type: 'applyLayout', layoutId: a.layoutId }
        : null;
    case 'showPanel':
    case 'hidePanel':
      return typeof a.panel === 'string' && ALLOWED_UI_PANELS.has(a.panel)
        ? { type, panel: a.panel }
        : null;
    case 'toggleSidebar':
      return { type: 'toggleSidebar' };
    case 'selectSymbol':
      return typeof a.symbol === 'string' && SAFE_SYMBOL_RE.test(a.symbol.trim())
        ? { type: 'selectSymbol', symbol: a.symbol.trim().toUpperCase() }
        : null;
    default:
      return null;
  }
}

/** What the Intelligence screen sells: these answer only a person who may open it. */
const INTELLIGENCE_TOOLS: ReadonlySet<string> = new Set(['get_structure_findings', 'get_previous_analysis', 'get_footprint_summary', 'get_agent_observations']);

/**
 * Tara AI's scoped, read-only (+ safe UI action request) tool registry.
 *
 * All tools of `TARA_TOOL_NAMES` live here behind `DefaultToolRegistry`. There is NO
 * order placement, prefill, modification, cancellation, square-off, billing,
 * broker credential, account deletion, agent start/stop, or admin tool in this
 * registry by construction.
 */
@Injectable()
export class TaraToolsService {
  private readonly log = new Logger(TaraToolsService.name);
  private readonly registry = new DefaultToolRegistry();
  private readonly specsCache: ToolSpec[];
  private activeContexts = new Map<string, ToolRunContext>();
  private ctxSeq = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly marketData: MarketDataService,
    private readonly marketIntel: MarketIntelService,
    private readonly workstation: WorkstationService,
    private readonly research: ResearchService,
    private readonly news: NewsService,
    private readonly knowledge: HybridKnowledgeService,
    @Optional() private readonly livePrices?: MarketPriceService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly access?: IntelligenceAccessService,
    @Optional() private readonly footprint?: FootprintService,
  ) {
    this.registerAll();
    this.specsCache = this.registry.specsFor(this.listNames());
  }

  listNames(): string[] {
    return [
      'get_market_overview',
      'get_instrument_quote',
      'get_historical_candles',
      'get_market_breadth',
      'get_sector_performance',
      'get_derivatives_summary',
      'get_structure_findings',
      'get_footprint_summary',
      'get_chart_context',
      'get_drawing_metadata',
      'get_market_structure',
      'get_quant_context',
      'get_agent_observations',
      'get_historical_decisions',
      'create_chart_drawing',
      'remove_chart_drawing',
      'compare_instruments',
      'get_company_research',
      'get_market_news',
      'search_knowledge_and_research',
      'get_previous_analysis',
      'get_agent_activity',
      'execute_ui_action',
    ];
  }

  specs(): ToolSpec[] {
    return this.specsCache;
  }

  /** Bars the database does not have come from where the charts get theirs. */
  private askBars() {
    return typeof this.marketIntel?.bridgeBase === 'function' ? askBridge(this.marketIntel.bridgeBase()) : undefined;
  }

  /** Create an isolated per-request tool context for audit traces & UI requests. */
  createContext(userId: string, pageContext?: ToolRunContext['pageContext']): ToolRunContext {
    return { userId, pageContext, requestedActions: [], traces: [] };
  }

  async invoke(
    name: string,
    args: Record<string, unknown>,
    runCtx: ToolRunContext,
  ): Promise<ToolEnvelope<unknown>> {
    const started = Date.now();
    const invocationId = `tara-${++this.ctxSeq}`;
    this.activeContexts.set(invocationId, runCtx);

    let envelope: ToolEnvelope<unknown>;
    try {
      const tool = this.registry.get(name);
      if (!tool) {
        // Never echo arbitrary/injected tool names into traces, DB, SSE or UI.
        envelope = unavailableEnvelope('unknown_tool', 'tool-registry', 'Requested tool is not in the permitted registry.', {
          status: 'restricted',
        });
      } else {
        if (tool.requiredCapability && this.entitlements) {
          const decision = await this.entitlements.check(runCtx.userId, tool.requiredCapability);
          if (!decision.allowed) {
            envelope = unavailableEnvelope(
              name,
              'entitlements',
              `This capability (${tool.requiredCapability}) is not enabled on the current plan.`,
              { status: 'restricted' },
            );
            this.recordTrace(runCtx, envelope, Date.now() - started);
            return envelope;
          }
        }
        if (INTELLIGENCE_TOOLS.has(name) && !(await this.mayReadIntelligence(runCtx.userId))) {
          envelope = unavailableEnvelope(name, 'entitlements', 'This is a part of StartOva Intelligence, which is not open on this account.', { status: 'restricted' });
          this.recordTrace(runCtx, envelope, Date.now() - started);
          return envelope;
        }
        // What the agents saw opens from Gold up, here as on the screen.
        if (name === 'get_agent_observations' && !(await this.mayReadAgents(runCtx.userId))) {
          envelope = unavailableEnvelope(name, 'entitlements', AGENTS_TEXT, { status: 'restricted' });
          this.recordTrace(runCtx, envelope, Date.now() - started);
          return envelope;
        }
        const raw = await withTimeout(
          this.registry.invoke(name, args, {
            userId: runCtx.userId,
            agentName: 'tara-orchestrator',
            invocationId,
          }),
          TOOL_TIMEOUT_MS,
          name,
        );
        envelope = raw as ToolEnvelope<unknown>;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log.warn(`tool "${name}" failed: ${msg}`);
      envelope = unavailableEnvelope(name, 'tool-runtime', 'This data source could not be reached right now.', {
        status: 'error',
      });
    } finally {
      this.activeContexts.delete(invocationId);
    }

    this.recordTrace(runCtx, envelope, Date.now() - started);
    return envelope;
  }

  /** Decided where the Intelligence screen is decided, so Tara tells nobody what that screen would refuse. */
  private async mayReadIntelligence(userId: string | null | undefined): Promise<boolean> {
    return !!userId && !!this.access && (await this.access.decide(userId)).allowed;
  }

  private async mayReadAgents(userId: string | null | undefined): Promise<boolean> {
    return !!userId && !!this.access && (await this.access.decide(userId)).agents;
  }

  private recordTrace(runCtx: ToolRunContext, env: ToolEnvelope<unknown>, durationMs: number): void {
    runCtx.traces.push({
      tool: env.tool,
      status: env.status,
      source: env.source,
      freshness: env.freshness,
      durationMs,
      asOf: env.asOf,
    });
  }

  private getCtx(invocationId: string): ToolRunContext | undefined {
    return this.activeContexts.get(invocationId);
  }

  private registerAll(): void {
    // 1. get_market_overview
    this.registry.register({
      spec: {
        name: 'get_market_overview',
        description: 'Get headline Indian market indices, market session status, and India VIX.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => {
        const now = new Date();
        const status = marketStatusAt(now);
        const indices = await this.marketData.indices().catch(() => []);
        if (indices.length === 0) {
          return unavailableEnvelope('get_market_overview', 'postgres-quote', 'No index quotes are currently stored.');
        }
        const vix = indices.find((q) => q.symbol === 'INDIAVIX') ?? null;
        const asOf = indices[0]?.updatedAt ? new Date(indices[0].updatedAt).toISOString() : null;
        const sources = Array.from(new Set(indices.map((q) => q.source)));
        const freshness: ToolFreshness =
          status === 'closed' ? 'closed' : sources.every((s) => s === 'dhan') ? 'live' : 'stale';

        return okEnvelope(
          'get_market_overview',
          sources.join('/') || 'postgres-quote',
          {
            marketStatus: status,
            indices: indices.slice(0, 8).map((q) => ({
              symbol: q.symbol,
              ltp: q.ltp,
              change: q.change,
              changePct: q.changePct,
              source: q.source,
              asOf: new Date(q.updatedAt).toISOString(),
            })),
            vix: vix ? { ltp: vix.ltp, changePct: vix.changePct } : null,
          },
          { asOf, freshness, missingFields: vix ? [] : ['INDIAVIX'] },
        );
      },
    });

    // 2. get_instrument_quote
    this.registry.register({
      spec: {
        name: 'get_instrument_quote',
        description: 'Get quote snapshot for 1 to 5 instrument symbols (e.g. ["NIFTY", "RELIANCE"]).',
        inputSchema: {
          type: 'object',
          properties: { symbols: { type: 'array', items: { type: 'string' }, maxItems: 5 } },
          required: ['symbols'],
        },
      },
      handler: async (args) => {
        const symbols = normalizeSymbolList(args.symbols, 5);
        if (symbols.length === 0) {
          return unavailableEnvelope('get_instrument_quote', 'validation', 'Provide 1 to 5 valid ticker symbols.');
        }
        const now = new Date();
        const stored = await this.marketData.quotesBySymbols(symbols).catch(() => []);
        const liveRows = this.livePrices
          ? await this.livePrices.liveQuotes(symbols, now).catch(() => [])
          : [];
        const liveMap = new Map(liveRows.map((r) => [r.symbol.toUpperCase(), r]));
        const storedMap = new Map(stored.map((q) => [q.symbol.toUpperCase(), q]));

        const rows = [];
        const missingFields: string[] = [];
        for (const sym of symbols) {
          const l = liveMap.get(sym);
          const s = storedMap.get(sym);
          if (l) {
            const change = l.previousClose !== null ? round2(l.ltp - l.previousClose) : null;
            const changePct =
              l.previousClose && l.previousClose !== 0 && change !== null
                ? round2((change / l.previousClose) * 100)
                : null;
            rows.push({
              symbol: sym,
              ltp: l.ltp,
              previousClose: l.previousClose,
              change,
              changePct,
              open: null,
              high: null,
              low: null,
              volume: null,
              source: 'dhan-bridge',
              asOf: l.updatedAt ? new Date(l.updatedAt).toISOString() : null,
            });
          } else if (s) {
            rows.push({
              symbol: sym,
              ltp: s.ltp,
              previousClose: s.close,
              change: s.change,
              changePct: s.changePct,
              open: s.open,
              high: s.high,
              low: s.low,
              volume: s.volume,
              source: s.source,
              asOf: new Date(s.updatedAt).toISOString(),
            });
          } else {
            missingFields.push(sym);
          }
        }

        if (rows.length === 0) {
          return unavailableEnvelope('get_instrument_quote', 'postgres-quote', `No quotes found for ${symbols.join(', ')}.`, {
            missingFields,
          });
        }
        const marketStatus = marketStatusAt(now);
        const hasSimulated = rows.some((r) => r.source !== 'dhan-bridge' && r.source !== 'dhan');
        const freshness: ToolFreshness = marketStatus === 'closed' ? 'closed' : hasSimulated ? 'stale' : 'live';

        return okEnvelope('get_instrument_quote', rows[0]!.source, rows, {
          asOf: rows[0]!.asOf,
          freshness,
          missingFields,
        });
      },
    });

    // 3. get_historical_candles
    this.registry.register({
      spec: {
        name: 'get_historical_candles',
        description: 'Fetch historical OHLCV bars and deterministic indicators (EMA20, RSI14, ATR14) for one symbol.',
        inputSchema: {
          type: 'object',
          properties: {
            symbol: { type: 'string' },
            timeframe: { type: 'string', enum: ['1m', '5m', '15m', '1h', '1d'] },
            lookbackDays: { type: 'number', minimum: 1, maximum: 180 },
          },
          required: ['symbol'],
        },
      },
      handler: async (args) => {
        const rawSym = typeof args.symbol === 'string' ? args.symbol.trim().toUpperCase() : '';
        if (!SAFE_SYMBOL_RE.test(rawSym)) {
          return unavailableEnvelope('get_historical_candles', 'validation', 'Invalid symbol.');
        }
        const tfRaw = typeof args.timeframe === 'string' ? args.timeframe.trim().toLowerCase() : '1d';
        const timeframe = CANDLE_TIMEFRAMES.has(tfRaw) ? tfRaw : '1d';
        const lookbackDays = Math.min(Math.max(1, Math.floor(Number(args.lookbackDays) || 30)), 180);
        const since = new Date(Date.now() - lookbackDays * 86_400_000);

        const inst = await this.prisma.instrument.findUnique({
          where: { symbol: rawSym },
          select: { id: true, symbol: true },
        });
        if (!inst) {
          return unavailableEnvelope('get_historical_candles', 'postgres-candle', `Unknown instrument ${rawSym}.`);
        }

        const rawBars = await this.prisma.candle.findMany({
          where: { instrumentId: inst.id, timeframe, bucketStart: { gte: since } },
          orderBy: { bucketStart: 'asc' },
          take: 250,
          select: { bucketStart: true, open: true, high: true, low: true, close: true, volume: true, source: true },
        });

        const bars = rawBars
          .map((b) => ({
            time: b.bucketStart.toISOString(),
            open: Number(b.open),
            high: Number(b.high),
            low: Number(b.low),
            close: Number(b.close),
            volume: Number(b.volume),
            source: b.source,
          }))
          .filter((b) => b.close > 0 && b.high >= b.low);

        if (bars.length === 0) {
          return unavailableEnvelope(
            'get_historical_candles',
            'postgres-candle',
            `No ${timeframe} candles stored for ${rawSym} in the last ${lookbackDays} day(s).`,
          );
        }

        const closes = bars.map((b) => b.close);
        const first = bars[0]!;
        const last = bars[bars.length - 1]!;
        const periodReturnPct = round2(((last.close - first.open) / first.open) * 100);
        const high = Math.max(...bars.map((b) => b.high));
        const low = Math.min(...bars.map((b) => b.low));

        return okEnvelope(
          'get_historical_candles',
          last.source === 'dhan' ? 'postgres-candle(dhan)' : `postgres-candle(${last.source})`,
          {
            symbol: rawSym,
            timeframe,
            barCount: bars.length,
            recentBars: bars.slice(-15),
            summary: { firstClose: first.close, lastClose: last.close, periodReturnPct, high, low },
            indicators: {
              ema20: computeEma(closes, 20),
              rsi14: computeRsi(closes, 14),
              atr14: computeAtr(bars, 14),
            },
          },
          {
            asOf: last.time,
            freshness: marketStatusAt(new Date()) === 'closed' ? 'closed' : 'unknown',
            missingFields: bars.length < 21 ? ['ema20_insufficient_bars'] : [],
          },
        );
      },
    });

    // 4. get_market_breadth
    this.registry.register({
      spec: {
        name: 'get_market_breadth',
        description: 'Get market breadth (advances, declines, unchanged) and top bullish/bearish strength leaders.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async (_args, ctx) => {
        const intel = await this.marketIntel.intel();
        // Rising and falling stocks are on Markets for everybody; the ranked lists are the Intelligence screen.
        const ranked = await this.mayReadIntelligence(ctx.userId);
        if (intel.status !== 'ok') {
          return unavailableEnvelope(
            'get_market_breadth',
            'workstation-market-intel',
            `Market breadth is currently ${intel.status} (${intel.reason}).`,
            { status: intel.status === 'disabled' ? 'restricted' : 'unavailable' },
          );
        }
        return okEnvelope(
          'get_market_breadth',
          'dhan-bridge/workstation',
          {
            breadth: intel.breadth,
            label: intel.breadth.label,
            ...(ranked && {
            topStrength: intel.boards.bull.rows.slice(0, 5).map((r) => ({
              symbol: r.symbol,
              changePct: r.changePct,
              rank: r.rank,
            })),
            topWeakness: intel.boards.bear.rows.slice(0, 5).map((r) => ({
              symbol: r.symbol,
              changePct: r.changePct,
              rank: r.rank,
            })),
            }),
          },
          { asOf: intel.snapshotAt, freshness: intel.stale ? 'stale' : intel.marketOpen ? 'live' : 'closed' },
        );
      },
    });

    // 5. get_sector_performance
    this.registry.register({
      spec: {
        name: 'get_sector_performance',
        description: 'Get sector index returns, leaders, and laggards from the live-feed market snapshot.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => {
        const intel = await this.marketIntel.intel();
        if (intel.status !== 'ok') {
          return unavailableEnvelope(
            'get_sector_performance',
            'workstation-market-intel',
            `Sector performance is currently ${intel.status} (${intel.reason}).`,
            { status: intel.status === 'disabled' ? 'restricted' : 'unavailable' },
          );
        }
        const sectors = intel.sectors ?? [];
        const sorted = [...sectors].sort((a, b) => (b.changePct ?? -999) - (a.changePct ?? -999));
        return okEnvelope(
          'get_sector_performance',
          'dhan-bridge/workstation',
          {
            sectors: sorted,
            leaders: sorted.slice(0, 3),
            laggards: sorted.slice(-3).reverse(),
          },
          { asOf: intel.snapshotAt, freshness: intel.stale ? 'stale' : intel.marketOpen ? 'live' : 'closed' },
        );
      },
    });

    // 6. get_derivatives_summary
    this.registry.register({
      spec: {
        name: 'get_derivatives_summary',
        description: 'Get option-chain summary (PCR, max pain, top Call/Put OI strikes) for an index or F&O symbol.',
        inputSchema: {
          type: 'object',
          properties: { symbol: { type: 'string' }, expiry: { type: 'string' } },
          required: ['symbol'],
        },
      },
      handler: async (args) => {
        if (!marketDisplayEnabled()) {
          return unavailableEnvelope(
            'get_derivatives_summary',
            'workstation-market-intel',
            'Derived derivatives intelligence is disabled on this deployment (WORKSTATION_MARKET_DISPLAY).',
            { status: 'restricted' },
          );
        }
        const symbol = typeof args.symbol === 'string' ? args.symbol.trim().toUpperCase() : '';
        if (!SAFE_SYMBOL_RE.test(symbol)) {
          return unavailableEnvelope('get_derivatives_summary', 'validation', 'Invalid derivatives symbol.');
        }
        const expiry = typeof args.expiry === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.expiry) ? args.expiry : undefined;
        const base = this.marketIntel.bridgeBase();
        const url = `${base}/optionchain?symbol=${encodeURIComponent(symbol)}${expiry ? `&expiry=${encodeURIComponent(expiry)}` : ''}`;
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(5_000) });
          if (!res.ok) {
            return unavailableEnvelope(
              'get_derivatives_summary',
              'dhan-bridge',
              `Option chain unavailable for ${symbol} (HTTP ${res.status}).`,
            );
          }
          const body = (await res.json()) as Record<string, unknown>;
          const rows = Array.isArray(body.rows)
            ? body.rows
            : Array.isArray(body.chain)
              ? body.chain
              : Array.isArray(body.strikes)
                ? body.strikes
                : [];
          const summary = summarizeOptionChain(rows as Array<Record<string, unknown>>);
          if (!summary) {
            return unavailableEnvelope(
              'get_derivatives_summary',
              'dhan-bridge',
              `Option chain returned no usable strike rows for ${symbol}.`,
            );
          }
          return okEnvelope(
            'get_derivatives_summary',
            'dhan-bridge/optionchain',
            { symbol, expiry: typeof body.expiry === 'string' ? body.expiry : expiry ?? null, ...summary },
            {
              asOf: typeof body.updatedAt === 'string' ? body.updatedAt : new Date().toISOString(),
              freshness: marketStatusAt(new Date()) === 'closed' ? 'closed' : 'live',
            },
          );
        } catch {
          return unavailableEnvelope(
            'get_derivatives_summary',
            'dhan-bridge',
            `Live-feed bridge could not supply an option chain for ${symbol}.`,
          );
        }
      },
    });

    // 7. get_structure_findings (customer-safe only — NEVER returns zoneId or paper trades)
    this.registry.register({
      spec: {
        name: 'get_structure_findings',
        description: 'Get customer-safe market structure evidence records (no prices, entries, stops, targets or paper trades).',
        inputSchema: {
          type: 'object',
          properties: {
            symbol: { type: 'string' },
            side: { type: 'string', enum: ['bull', 'bear'] },
            limit: { type: 'number', minimum: 1, maximum: 20 },
          },
        },
      },
      handler: async (args) => {
        const symbol =
          typeof args.symbol === 'string' && SAFE_SYMBOL_RE.test(args.symbol.trim())
            ? args.symbol.trim().toUpperCase()
            : undefined;
        const side = args.side === 'bull' || args.side === 'bear' ? args.side : undefined;
        const take = Math.min(Math.max(1, Math.floor(Number(args.limit) || 10)), 20);

        const rows = await this.prisma.decisionRecord.findMany({
          where: { ...(symbol ? { symbol } : {}), ...(side ? { side } : {}) },
          orderBy: { createdAt: 'desc' },
          take,
          // Strictly customer-safe projection: zoneId omitted!
          select: {
            id: true,
            recordKey: true,
            symbol: true,
            side: true,
            state: true,
            reasonCode: true,
            summary: true,
            ruleVersion: true,
            candleAt: true,
            scanAt: true,
          },
        });
        if (rows.length === 0) {
          return unavailableEnvelope('get_structure_findings', 'decision-record', 'No matching structure records stored yet.');
        }
        return okEnvelope('get_structure_findings', 'decision-record', rows, {
          asOf: rows[0]!.scanAt.toISOString(),
          freshness: marketStatusAt(new Date()) === 'closed' ? 'closed' : 'unknown',
        });
      },
    });

    // 8. get_chart_context
    this.registry.register({
      spec: {
        name: 'get_chart_context',
        description: 'Read the chart the user has open: symbol, timeframe, last bars, structure, breaks, levels, indicators, and what you drew on it.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async (_args, ctx) => {
        const runCtx = this.getCtx(ctx.invocationId);
        const pc = runCtx?.pageContext;
        if (!pc || (!pc.symbol && !pc.route)) {
          return unavailableEnvelope('get_chart_context', 'page-context', 'No active chart or workspace context reported.');
        }
        return okEnvelope('get_chart_context', 'page-context', pc, {
          // The time of the bars, not of the question.
          asOf: pc.chart?.dataAsOf ?? null,
          freshness: !pc.chart ? 'unknown' : pc.chart.fresh === 'live' ? 'live' : pc.chart.fresh === 'closed' ? 'closed' : 'stale',
        });
      },
    });

    // What the chart, the stored bars, the agents and the caller's own trades say (`context-tools.ts`).
    const symbolArg = { symbol: { type: 'string' } };
    this.registry.register({
      spec: { name: 'get_drawing_metadata', description: 'Read the records of your own drawings on the open chart: the bars each stands on, the rule that found it, whether it still counts, and why one went. Use this for every question about a drawing.', inputSchema: { type: 'object', properties: {} } },
      handler: async (_args, ctx) => drawingMetadata(this.getCtx(ctx.invocationId)?.pageContext?.chart),
    });
    this.registry.register({
      spec: { name: 'get_market_structure', description: 'Structure, newest break, liquidity, day type and indicators of ANY stored instrument from finished bars. For one that is not on the chart, or for another timeframe.', inputSchema: { type: 'object', properties: { ...symbolArg, timeframe: { type: 'string', enum: ['5m', '15m', '1h', '1d'] } }, required: ['symbol'] } },
      handler: (args) => marketStructure(this.prisma, args, new Date(), this.askBars()),
    });
    this.registry.register({
      spec: { name: 'get_quant_context', description: 'Statistics of the past of one instrument from daily bars: volatility and where it stands in the year, size of the last move against a usual day, how often breakouts held (with the number of cases), past losses, relation to NIFTY. Counts, never a forecast.', inputSchema: { type: 'object', properties: symbolArg, required: ['symbol'] } },
      handler: (args) => quantContext(this.prisma, args, new Date(), this.askBars()),
    });
    this.registry.register({
      spec: { name: 'get_agent_observations', description: 'What each StartOva Intelligence agent found on one F&O stock, for and against, with their conflicts. No prices and no trades.', inputSchema: { type: 'object', properties: symbolArg, required: ['symbol'] } },
      handler: (args) => agentObservations(this.prisma, args, CHECK_AGENT),
    });
    this.registry.register({
      spec: { name: 'get_historical_decisions', description: "The user's OWN filled paper orders of the last days and, where an agent placed one on their account, the evidence it recorded for and against. Never another account and never the agents' own book.", inputSchema: { type: 'object', properties: { ...symbolArg, days: { type: 'number', minimum: 1, maximum: 30 } } } },
      handler: (args, ctx) => (ctx.userId ? ownDecisions(this.prisma, ctx.userId, args) : Promise.resolve(unavailableEnvelope('get_historical_decisions', 'own-paper-orders', 'Nobody is signed in.'))),
    });
    for (const op of ['create', 'remove'] as const) {
      const name = `${op}_chart_drawing` as const;
      this.registry.register({
        spec: { name, description: op === 'create' ? 'Ask the open chart to find and draw one thing. You name WHAT; the chart measures WHERE, and draws nothing when it is not there. You cannot give a price.' : 'Take one of your drawings off the open chart. Drawings of the user are never touched.', inputSchema: { type: 'object', properties: { what: { type: 'string', enum: [...DRAWABLE] } }, required: ['what'] } },
        handler: async (args, ctx) => {
          const run = this.getCtx(ctx.invocationId), action = drawAction(op, args.what);
          if (!action) return unavailableEnvelope(name, 'chart-studies', 'That is not one of the things the chart can draw.', { status: 'restricted' });
          if (!run?.pageContext?.chart) return unavailableEnvelope(name, 'page-context', 'No chart that can be drawn on is open.');
          run.requestedActions.push({ action, status: 'requested' });
          return okEnvelope(name, 'chart-studies', { action, status: 'requested' }, { asOf: run.pageContext.chart.dataAsOf, freshness: 'unknown', note: 'The chart measures and draws it after your answer. Do not name its price: the chart says it.' });
        },
      });
    }

    // 9. compare_instruments
    this.registry.register({
      spec: {
        name: 'compare_instruments',
        description: 'Compare 2 to 5 instruments over the same window (1d, 5d, 1m, 3m) on return and volatility.',
        inputSchema: {
          type: 'object',
          properties: {
            symbols: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 5 },
            window: { type: 'string', enum: ['1d', '5d', '1m', '3m'] },
          },
          required: ['symbols'],
        },
      },
      handler: async (args) => {
        const symbols = normalizeSymbolList(args.symbols, 5);
        if (symbols.length < 2) {
          return unavailableEnvelope('compare_instruments', 'validation', 'Provide 2 to 5 valid symbols to compare.');
        }
        const win = typeof args.window === 'string' && args.window in COMPARE_WINDOWS_DAYS ? args.window : '1m';
        const since = new Date(Date.now() - COMPARE_WINDOWS_DAYS[win]! * 86_400_000);
        const timeframe = win === '1d' ? '15m' : '1d';

        const rows = [];
        const missingFields: string[] = [];
        for (const sym of symbols) {
          const inst = await this.prisma.instrument.findUnique({ where: { symbol: sym }, select: { id: true } });
          if (!inst) {
            missingFields.push(sym);
            continue;
          }
          const bars = await this.prisma.candle.findMany({
            where: { instrumentId: inst.id, timeframe, bucketStart: { gte: since } },
            orderBy: { bucketStart: 'asc' },
            take: 120,
            select: { open: true, high: true, low: true, close: true, bucketStart: true, source: true },
          });
          if (bars.length < 2) {
            missingFields.push(sym);
            continue;
          }
          const first = Number(bars[0]!.open);
          const last = Number(bars[bars.length - 1]!.close);
          const high = Math.max(...bars.map((b) => Number(b.high)));
          const low = Math.min(...bars.map((b) => Number(b.low)));
          rows.push({
            symbol: sym,
            bars: bars.length,
            startClose: round2(Number(bars[0]!.close)),
            lastClose: round2(last),
            returnPct: first > 0 ? round2(((last - first) / first) * 100) : null,
            rangePct: low > 0 ? round2(((high - low) / low) * 100) : null,
            source: bars[bars.length - 1]!.source,
            asOf: bars[bars.length - 1]!.bucketStart.toISOString(),
          });
        }
        if (rows.length === 0) {
          return unavailableEnvelope('compare_instruments', 'postgres-candle', `No ${timeframe} history found for comparison.`, {
            missingFields,
          });
        }
        return okEnvelope('compare_instruments', 'postgres-candle', { window: win, timeframe, rows }, {
          asOf: rows[0]!.asOf,
          freshness: marketStatusAt(new Date()) === 'closed' ? 'closed' : 'unknown',
          missingFields,
        });
      },
    });

    // 10. get_company_research
    this.registry.register({
      spec: {
        name: 'get_company_research',
        description: 'Get company overview, ratios, and fundamentals snapshot with filing provenance.',
        inputSchema: {
          type: 'object',
          properties: { symbol: { type: 'string' } },
          required: ['symbol'],
        },
      },
      handler: async (args) => {
        if (!marketDisplayEnabled()) {
          return unavailableEnvelope('get_company_research', 'research-service', 'Company figures are not shown on this deployment (WORKSTATION_MARKET_DISPLAY).', { status: 'restricted' });
        }
        const symbol = typeof args.symbol === 'string' ? args.symbol.trim().toUpperCase() : '';
        if (!SAFE_SYMBOL_RE.test(symbol)) {
          return unavailableEnvelope('get_company_research', 'validation', 'Invalid company symbol.');
        }
        const ratios = await this.research.ratiosSection(symbol, 'annual');
        return okEnvelope(
          'get_company_research',
          'research-service',
          {
            symbol,
            periodType: 'annual',
            ratios,
            generatedAt: new Date().toISOString(),
          },
          {
            asOf: new Date().toISOString(),
            freshness: 'unknown',
          },
        );
      },
    });

    // 11. get_market_news
    this.registry.register({
      spec: {
        name: 'get_market_news',
        description: 'Get recent Indian financial news headlines from public RSS / broker newswires.',
        inputSchema: {
          type: 'object',
          properties: {
            topic: { type: 'string' },
            limit: { type: 'number', minimum: 1, maximum: 15 },
          },
        },
      },
      handler: async (args) => {
        const limit = Math.min(Math.max(1, Math.floor(Number(args.limit) || 8)), 15);
        const topic = typeof args.topic === 'string' ? args.topic.trim().toLowerCase() : '';
        const items = await this.news.headlines(40);
        const filtered = topic
          ? items.filter(
              (n) => n.title.toLowerCase().includes(topic) || n.summary.toLowerCase().includes(topic),
            )
          : items;
        const selected = filtered.slice(0, limit).map((n) => ({
          title: n.title,
          publisher: n.publisher,
          publishedAt: n.publishedAt,
          url: n.url,
        }));
        if (selected.length === 0) {
          return unavailableEnvelope(
            'get_market_news',
            'news-rss',
            topic ? `No recent headlines matched "${topic}".` : 'No news headlines available right now.',
          );
        }
        return okEnvelope('get_market_news', 'news-rss', selected, {
          asOf: selected[0]!.publishedAt,
          freshness: 'live',
        });
      },
    });

    // 12. search_knowledge_and_research (Phase 3 hybrid RAG — customer-safe only!)
    this.registry.register({
      spec: {
        name: 'search_knowledge_and_research',
        description: 'Search StartOva curated canonical concepts and prior customer-safe structure analyses with citations.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            kinds: {
              type: 'array',
              items: { type: 'string', enum: ['concept', 'prior_analysis'] },
            },
            limit: { type: 'number', minimum: 1, maximum: 10 },
          },
          required: ['query'],
        },
      },
      handler: async (args, ctx) => {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) {
          return unavailableEnvelope('search_knowledge_and_research', 'validation', 'Query is required.');
        }
        const asked = Array.isArray(args.kinds)
          ? (args.kinds.filter((k) => k === 'concept' || k === 'prior_analysis') as KnowledgeKind[])
          : undefined;
        // Concepts are for everybody; earlier structure analyses are the Intelligence screen.
        const kinds: KnowledgeKind[] | undefined = (await this.mayReadIntelligence(ctx.userId)) ? asked : ['concept'];
        const result = await this.knowledge.search(query, {
          kinds,
          limit: Math.min(Math.max(1, Math.floor(Number(args.limit) || 6)), 10),
        });
        return okEnvelope(
          'search_knowledge_and_research',
          `hybrid-rag(${result.matchMode})`,
          result,
          {
            asOf: result.chunks[0]?.asOf ?? null,
            freshness: 'unknown',
            status: result.covered ? 'ok' : 'unavailable',
            note: result.note,
          },
        );
      },
    });

    // 13. get_previous_analysis (customer-safe DecisionRecord ONLY — never admin DailyIntelligenceBrief)
    this.registry.register({
      spec: {
        name: 'get_previous_analysis',
        description: 'Retrieve prior customer-safe structure evidence records (DecisionRecord) for review. Never includes admin-only Trader CEO briefs or paper trades.',
        inputSchema: {
          type: 'object',
          properties: {
            symbol: { type: 'string' },
            limit: { type: 'number', minimum: 1, maximum: 10 },
          },
        },
      },
      handler: async (args) => {
        const symbol =
          typeof args.symbol === 'string' && SAFE_SYMBOL_RE.test(args.symbol.trim())
            ? args.symbol.trim().toUpperCase()
            : undefined;
        const take = Math.min(Math.max(1, Math.floor(Number(args.limit) || 5)), 10);

        const recs = await this.prisma.decisionRecord.findMany({
          where: symbol ? { symbol } : {},
          orderBy: { createdAt: 'desc' },
          take,
          select: {
            id: true,
            recordKey: true,
            symbol: true,
            side: true,
            state: true,
            reasonCode: true,
            summary: true,
            checks: true,
            ruleVersion: true,
            candleAt: true,
            scanAt: true,
          },
        });
        if (recs.length === 0) {
          return unavailableEnvelope(
            'get_previous_analysis',
            'decision-record',
            symbol ? `No prior structure record for ${symbol}.` : 'No prior structure records stored yet.',
          );
        }

        const safeRecs = recs.map((r) => ({
          ...r,
          checks: projectSafeChecks(r.checks),
        }));
        return okEnvelope('get_previous_analysis', 'decision-record', safeRecs, {
          asOf: recs[0]!.scanAt.toISOString(),
          freshness: 'closed',
        });
      },
    });

    // 14. get_agent_activity (customer-safe aggregate telemetry only — NO stack traces or paper book)
    this.registry.register({
      spec: {
        name: 'get_agent_activity',
        description: 'Get real platform execution summary: active background leases and Intelligence pipeline run counts (customer-safe, no secrets or internal trades).',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => {
        const core = await this.workstation.core();
        const now = new Date();
        const activeLeases = await this.prisma.jobLease.count({
          where: { expiresAt: { gt: now } },
        });
        return okEnvelope(
          'get_agent_activity',
          'telemetry/workstation',
          {
            activeLeases,
            runsToday: core.runsToday,
            failedToday: core.failedToday,
            lastRunAt: core.lastRunAt,
            lastOkAt: core.lastOkAt,
            sinceIstMidnight: core.since,
          },
          { asOf: core.lastRunAt ?? now.toISOString(), freshness: 'live' },
        );
      },
    });

    // 16. get_footprint_summary (read-only observational order-flow evidence; Intelligence-gated)
    this.registry.register({
      spec: {
        name: 'get_footprint_summary',
        description:
          'Read-only observational footprint evidence for an NSE/BSE share or an NSE_FNO/BSE_FNO future or option: volume by price, estimated buy/sell volume, delta and cumulative delta, open interest, the zones where one side was ahead, stacked imbalances, absorption, and each session beside the one before. For an option, `underlyingKey` names the future to read beside it. The side of a trade is estimated via the tick rule, and `missed` says how much volume was not recorded; name both when you explain. Never a trade signal or recommendation.',
        inputSchema: {
          type: 'object',
          properties: {
            key: {
              type: 'string',
              description: 'Segment-qualified instrument key, e.g. NSE:RELIANCE, NSE_FNO:NIFTY-JAN2027-FUT, NSE_FNO:BANKNIFTY-JAN2027-62300-CE, or with the day of a weekly expiry NSE_FNO:NIFTY-05JAN2027-25000-CE',
            },
            timeframe: {
              type: 'number',
              description: 'Candle timeframe in minutes: 1, 5, 15 or 60 (default 5)',
            },
          },
          required: ['key'],
        },
      },
      handler: async (args) => {
        if (!marketDisplayEnabled()) {
          return unavailableEnvelope('get_footprint_summary', 'footprint', 'Market data display is disabled on this server.', { status: 'restricted' });
        }
        if (!this.footprint) {
          return unavailableEnvelope('get_footprint_summary', 'footprint', 'Footprint service is not configured.');
        }
        const key = typeof args.key === 'string' ? args.key.trim().toUpperCase() : '';
        if (!SAFE_FOOTPRINT_KEY_RE.test(key)) {
          return unavailableEnvelope('get_footprint_summary', 'footprint', 'Invalid footprint instrument key. Use EXCHANGE:SYMBOL (NSE, BSE, NSE_FNO, BSE_FNO).');
        }
        const tfNum = args.timeframe === undefined ? 5 : Number(args.timeframe);
        if (!FOOTPRINT_TFS.has(tfNum)) {
          return unavailableEnvelope('get_footprint_summary', 'footprint', 'Timeframe must be 1, 5, 15 or 60 minutes.');
        }
        const summary = await this.footprint.summary(key, tfNum as 1 | 5 | 15 | 60);
        if (!summary.available) {
          return unavailableEnvelope('get_footprint_summary', 'footprint', summary.reason);
        }
        const staleMs = Math.max(5 * 60_000, tfNum * 60_000 * 2);
        const freshness: ToolFreshness =
          summary.dataKind !== 'REALTIME_RECORDED'
            ? 'unknown'
            : !summary.marketOpen
              ? 'closed'
              : summary.dataAgeMs > staleMs
                ? 'stale'
                : 'live';
        return okEnvelope('get_footprint_summary', 'footprint', summary, {
          asOf: new Date(summary.latestBarTime).toISOString(),
          freshness,
          note: summary.note,
        });
      },
    });

    // 15. execute_ui_action (strict allowlist; never executes server-side, never places orders)
    this.registry.register({
      spec: {
        name: 'execute_ui_action',
        description: 'Request a safe workspace UI action (navigate, setTheme, chartTimeframe, applyLayout, showPanel, hidePanel, toggleSidebar, selectSymbol). Never places orders.',
        inputSchema: {
          type: 'object',
          properties: {
            action: { type: 'object' },
          },
          required: ['action'],
        },
      },
      handler: async (args, ctx) => {
        const validated = validateRequestedUiAction(args.action);
        if (!validated) {
          return unavailableEnvelope(
            'execute_ui_action',
            'ui-allowlist',
            'Requested UI action is not in the permitted workspace vocabulary.',
            { status: 'restricted' },
          );
        }
        const runCtx = this.getCtx(ctx.invocationId);
        runCtx?.requestedActions.push({ action: validated, status: 'requested' });
        return okEnvelope('execute_ui_action', 'ui-allowlist', { action: validated, status: 'requested' }, {
          asOf: new Date().toISOString(),
          freshness: 'live',
          note: 'Forwarded to the browser to execute and verify.',
        });
      },
    });
  }
}
