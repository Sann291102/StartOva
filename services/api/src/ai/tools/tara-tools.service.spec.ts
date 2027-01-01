import { describe, expect, it, vi } from 'vitest';
import type { MarketDataService } from '../../market-data/market-data.service';
import type { NewsService } from '../../news/news.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ResearchService } from '../../research/research.service';
import type { MarketIntelService } from '../../workstation/market-intel.service';
import type { WorkstationService } from '../../workstation/workstation.service';
import type { HybridKnowledgeService } from '../knowledge/hybrid-knowledge.service';
import {
  TaraToolsService,
  computeAtr,
  computeEma,
  computeRsi,
  summarizeOptionChain,
  validateRequestedUiAction,
} from './tara-tools.service';
import { TARA_TOOL_NAMES } from './tool-envelope';
import type { IntelligenceAccessService } from '../../workstation/intelligence-access.service';

function makeToolsService(overrides: Partial<{
  prisma: Partial<PrismaService>;
  marketData: Partial<MarketDataService>;
  marketIntel: Partial<MarketIntelService>;
  workstation: Partial<WorkstationService>;
  research: Partial<ResearchService>;
  news: Partial<NewsService>;
  knowledge: Partial<HybridKnowledgeService>;
}> = {}, intelligence = true, agents = intelligence) {
  const prisma = {
    instrument: { findUnique: vi.fn(async () => null) },
    candle: { findMany: vi.fn(async () => []) },
    decisionRecord: { findMany: vi.fn(async () => []) },
    dailyIntelligenceBrief: { findUnique: vi.fn(async () => null), findFirst: vi.fn(async () => null) },
    jobLease: { count: vi.fn(async () => 2) },
    ...overrides.prisma,
  } as unknown as PrismaService;

  const marketData = {
    indices: vi.fn(async () => []),
    quotesBySymbols: vi.fn(async () => []),
    ...overrides.marketData,
  } as unknown as MarketDataService;

  const marketIntel = {
    intel: vi.fn(async () => ({ status: 'unavailable', reason: 'feed_unreachable', snapshotAt: new Date().toISOString(), rulesVersion: 'v1' })),
    bridgeBase: vi.fn(() => 'http://127.0.0.1:4600'),
    ...overrides.marketIntel,
  } as unknown as MarketIntelService;

  const workstation = {
    core: vi.fn(async () => ({
      runsToday: 12,
      failedToday: 1,
      lastRunAt: new Date().toISOString(),
      lastOkAt: new Date().toISOString(),
      since: new Date().toISOString(),
    })),
    ...overrides.workstation,
  } as unknown as WorkstationService;

  const research = {
    snapshot: vi.fn(async () => ({
      symbol: 'INFY',
      periodType: 'annual',
      overview: { ok: false, reason: 'not configured' },
      ratios: { ok: false, reason: 'not configured' },
      provider: 'none',
      generatedAt: new Date().toISOString(),
    })),
    ...overrides.research,
  } as unknown as ResearchService;

  const news = {
    headlines: vi.fn(async () => []),
    ...overrides.news,
  } as unknown as NewsService;

  const knowledge = {
    search: vi.fn(async () => ({
      query: 'fvg',
      covered: false,
      matchMode: 'none',
      minScore: 0.25,
      chunks: [],
      note: 'Not covered',
    })),
    ...overrides.knowledge,
  } as unknown as HybridKnowledgeService;

  return new TaraToolsService(prisma, marketData, marketIntel, workstation, research, news, knowledge, undefined, undefined, { decide: async () => ({ allowed: intelligence, agents }) } as unknown as IntelligenceAccessService);
}

describe('TaraToolsService registry & boundaries', () => {
  it('registers every approved tool and zero forbidden tools', () => {
    const svc = makeToolsService();
    const names = svc.listNames();
    expect(names).toEqual([...TARA_TOOL_NAMES]);
    expect(svc.specs().length).toBe(23);

    const forbidden = [
      'place_order',
      'modify_order',
      'cancel_order',
      'prefill_order',
      'square_off',
      'override_discipline',
      'update_billing',
      'read_broker_secret',
      'delete_account',
      'start_agent',
      'stop_agent',
      'admin_action',
    ];
    for (const f of forbidden) {
      expect(names).not.toContain(f);
    }
  });

  it('rejects unknown/disallowed tools with status=restricted', async () => {
    const svc = makeToolsService();
    const ctx = svc.createContext('u-1');
    const env = await svc.invoke('place_order', { symbol: 'NIFTY', qty: 50 }, ctx);
    expect(env.status).toBe('restricted');
    expect(env.tool).toBe('unknown_tool');
    expect(env.data).toBeNull();
    expect(ctx.traces[0]?.tool).toBe('unknown_tool');
    expect(ctx.traces[0]?.status).toBe('restricted');
  });

  it('tells a Basic customer that the agents are part of Gold, and keeps the rest open', async () => {
    const ask = (svc: TaraToolsService, tool: string) => svc.invoke(tool, { symbol: 'INFY' }, { userId: 'u', traces: [] } as never);
    const basic = makeToolsService({}, true, false);
    const refused = await ask(basic, 'get_agent_observations');
    expect(refused.status).toBe('restricted');
    expect(JSON.stringify(refused)).toContain('The agents are part of the Gold plan.');
    for (const tool of ['get_structure_findings', 'get_previous_analysis', 'get_footprint_summary']) expect((await ask(basic, tool)).status, tool).not.toBe('restricted');
    expect((await ask(makeToolsService(), 'get_agent_observations')).status).not.toBe('restricted');
  });

  it('tells nobody without Intelligence what that screen would refuse', async () => {
    const search = vi.fn(async () => ({ query: 'x', covered: false, matchMode: 'none', minScore: 0, chunks: [], note: '' }));
    const row = { symbol: 'TESTONE', changePct: 1, rank: 1 };
    const world = { knowledge: { search } as never, marketIntel: { intel: async () => ({ status: 'ok', breadth: { label: 'Mixed' }, boards: { bull: { rows: [row] }, bear: { rows: [row] } }, snapshotAt: new Date().toISOString() }) } as never };
    const ask = (svc: TaraToolsService, tool: string) => svc.invoke(tool, { query: 'order block', kinds: ['prior_analysis'] }, { userId: 'u', traces: [] } as never);
    const free = makeToolsService(world, false);
    for (const tool of ['get_structure_findings', 'get_previous_analysis', 'get_footprint_summary']) expect((await ask(free, tool)).status, tool).toBe('restricted');
    const breadth = (await ask(free, 'get_market_breadth')) as unknown as { status: string; data: object };
    expect(breadth.status).toBe('ok');
    expect(Object.keys(breadth.data)).toEqual(['breadth', 'label']);
    await ask(free, 'search_knowledge_and_research');
    expect(search).toHaveBeenLastCalledWith('order block', expect.objectContaining({ kinds: ['concept'] }));

    const subscriber = makeToolsService(world);
    expect(Object.keys(((await ask(subscriber, 'get_market_breadth')) as unknown as { data: object }).data)).toContain('topStrength');
    await ask(subscriber, 'search_knowledge_and_research');
    expect(search).toHaveBeenLastCalledWith('order block', expect.objectContaining({ kinds: ['prior_analysis'] }));
  });

  it('omits zoneId from get_structure_findings and records safe summary fields only', async () => {
    const findMany = vi.fn(async (_arg: { select: Record<string, boolean> }) => [
      {
        id: 'dr-1',
        recordKey: 'NIFTY|bull|z1',
        symbol: 'NIFTY',
        side: 'bull',
        state: 'waiting_retest',
        reasonCode: 'RETEST',
        summary: 'Structure holding steady.',
        ruleVersion: 'v1',
        candleAt: new Date('2026-12-21T09:30:00Z'),
        scanAt: new Date('2026-12-21T09:35:00Z'),
      },
    ]);
    const svc = makeToolsService({ prisma: { decisionRecord: { findMany } } as unknown as Partial<PrismaService> });
    const ctx = svc.createContext('u-1');
    const env = await svc.invoke('get_structure_findings', { symbol: 'nifty', side: 'bull' }, ctx);

    expect(env.status).toBe('ok');
    const callArg = findMany.mock.calls[0]?.[0] as { select: Record<string, boolean> };
    expect(callArg.select.zoneId).toBeUndefined();
  });

  it('validates execute_ui_action and rejects disallowed routes/layouts/orders', async () => {
    expect(validateRequestedUiAction({ type: 'navigate', href: '/admin' })).toBeNull();
    expect(validateRequestedUiAction({ type: 'navigate', href: '/research?evil=1#frag' })).toEqual({
      type: 'navigate',
      href: '/research',
    });
    expect(validateRequestedUiAction({ type: 'applyLayout', layoutId: 'evil' })).toBeNull();
    expect(validateRequestedUiAction({ type: 'placeOrder', symbol: 'NIFTY' })).toBeNull();
    expect(validateRequestedUiAction({ type: 'applyLayout', layoutId: 'scalping' })).toEqual({
      type: 'applyLayout',
      layoutId: 'scalping',
    });

    const svc = makeToolsService();
    const ctx = svc.createContext('u-1');
    const bad = await svc.invoke('execute_ui_action', { action: { type: 'navigate', href: '/admin' } }, ctx);
    expect(bad.status).toBe('restricted');
    expect(ctx.requestedActions).toHaveLength(0);

    const good = await svc.invoke('execute_ui_action', { action: { type: 'chartTimeframe', timeframe: '15m' } }, ctx);
    expect(good.status).toBe('ok');
    expect(ctx.requestedActions).toEqual([{ action: { type: 'chartTimeframe', timeframe: '15m' }, status: 'requested' }]);
  });

  it('returns aggregate platform counts only from get_agent_activity', async () => {
    const svc = makeToolsService();
    const ctx = svc.createContext('u-1');
    const env = await svc.invoke('get_agent_activity', {}, ctx);
    expect(env.status).toBe('ok');
    expect(env.data).toMatchObject({ activeLeases: 2, runsToday: 12, failedToday: 1 });
  });

  it('restricts get_derivatives_summary when WORKSTATION_MARKET_DISPLAY is off', async () => {
    const prev = process.env.WORKSTATION_MARKET_DISPLAY;
    process.env.WORKSTATION_MARKET_DISPLAY = 'off';
    try {
      const svc = makeToolsService();
      const ctx = svc.createContext('u-1');
      const env = await svc.invoke('get_derivatives_summary', { symbol: 'NIFTY' }, ctx);
      expect(env.status).toBe('restricted');
      expect(env.data).toBeNull();
    } finally {
      if (prev === undefined) delete process.env.WORKSTATION_MARKET_DISPLAY;
      else process.env.WORKSTATION_MARKET_DISPLAY = prev;
    }
  });
});

describe('deterministic indicator and option-chain helpers', () => {
  it('computes EMA, RSI and ATR deterministically', () => {
    const closes = Array.from({ length: 30 }, (_, i) => 100 + i * 2);
    expect(computeEma(closes, 20)).toBeGreaterThan(100);
    expect(computeRsi(closes, 14)).toBe(100);
    expect(computeEma([100, 101], 20)).toBeNull();

    const bars = closes.map((c) => ({ high: c + 2, low: c - 2, close: c }));
    expect(computeAtr(bars, 14)).toBe(4);
  });

  it('computes PCR and max pain from option-chain rows', () => {
    const summary = summarizeOptionChain([
      { strike: 24000, callOi: 100, putOi: 500 },
      { strike: 24500, callOi: 300, putOi: 300 },
      { strike: 25000, callOi: 600, putOi: 100 },
    ]);
    expect(summary).not.toBeNull();
    expect(summary!.totalCallOi).toBe(1000);
    expect(summary!.totalPutOi).toBe(900);
    expect(summary!.pcr).toBe(0.9);
    expect(summary!.maxPain).toBe(24500);
  });
});
