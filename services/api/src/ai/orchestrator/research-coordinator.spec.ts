import { describe, expect, it } from 'vitest';
import type { ToolEnvelope } from '../tools/tool-envelope';
import {
  analyzeEvidenceBundle,
  formatCoordinatorBlock,
  selectCoordinatorTools,
  shouldUseCoordinator,
} from './research-coordinator';

const okEnv = (tool: string, data: unknown, freshness: ToolEnvelope['freshness'] = 'live'): ToolEnvelope<unknown> => ({
  tool,
  status: 'ok',
  source: 'test-source',
  asOf: '2026-12-22T05:00:00Z',
  freshness,
  missingFields: [],
  data,
});

describe('ResearchCoordinator helpers', () => {
  it('activates on divergence, comparison, contradiction and post-mortem queries', () => {
    expect(shouldUseCoordinator('Why is NIFTY weak while Bank NIFTY is holding up?', 'technical')).toBe(true);
    expect(shouldUseCoordinator('Investigate why the previous analysis was wrong', 'general')).toBe(true);
    expect(shouldUseCoordinator('What is my wallet balance?', 'portfolio')).toBe(false);
  });

  it('plans a bounded set of read-only tools matching the question', () => {
    const tools = selectCoordinatorTools('Why is NIFTY weak while Bank NIFTY options show high PCR and news hits?').map(
      (t) => t.name,
    );
    expect(tools).toContain('get_market_overview');
    expect(tools).toContain('get_market_breadth');
    expect(tools).toContain('get_sector_performance');
    expect(tools).toContain('get_derivatives_summary');
    expect(tools).toContain('get_market_news');
    expect(tools.length).toBeLessThanOrEqual(6);
  });

  it('detects sector-vs-breadth and index-vs-PCR contradictions and reports Mixed evidence', () => {
    const envs: ToolEnvelope<unknown>[] = [
      okEnv('get_market_breadth', { breadth: { advancing: 12, declining: 38, label: 'Broad decline' } }),
      okEnv('get_sector_performance', { leaders: [{ symbol: 'BANK', changePct: 1.4 }] }),
      okEnv('get_market_overview', { indices: [{ symbol: 'NIFTY', changePct: -0.9 }] }),
      okEnv('get_derivatives_summary', { pcr: 1.4 }),
      {
        tool: 'get_market_news',
        status: 'unavailable',
        source: 'news-rss',
        asOf: null,
        freshness: 'unknown',
        missingFields: [],
        data: null,
        note: 'feed down',
      },
    ];

    const summary = analyzeEvidenceBundle(envs);
    expect(summary.agreement).toBe('Mixed evidence');
    expect(summary.contradictions.length).toBe(2);
    expect(summary.missingSources).toEqual(['get_market_news: feed down']);

    const block = formatCoordinatorBlock(envs, summary);
    expect(block).toContain('DETECTED CONTRADICTIONS:');
    expect(block).toContain('UNAVAILABLE SOURCES');
    expect(block).toContain('Agreement: Mixed evidence');
  });

  it('leaves the whole market out of a question about one named share', () => {
    const tools = (q: string, named = true) => selectCoordinatorTools(q, { symbol: 'LODHA', named }).map((t) => t.name);
    expect(tools('Why do the agents disagree on LODHA?')).toEqual(['get_market_structure', 'get_agent_observations', 'get_quant_context']);
    expect(tools('Why is LODHA falling?')).toContain('get_sector_performance');
    expect(tools('Why do the agents disagree?', false)).toContain('get_market_breadth');
  });

  it('reports Insufficient data when fewer than 2 sources succeed', () => {
    const summary = analyzeEvidenceBundle([
      okEnv('get_market_overview', { indices: [] }),
      {
        tool: 'get_market_breadth',
        status: 'unavailable',
        source: 'workstation',
        asOf: null,
        freshness: 'unknown',
        missingFields: [],
        data: null,
        note: 'offline',
      },
    ]);
    expect(summary.agreement).toBe('Insufficient data');
  });
});
