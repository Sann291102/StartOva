import { describe, expect, it } from 'vitest';
import type { TradeCandidate } from '@startova/strategy-core';
import { buildBriefing, claudeReviewerConfig, compare, parseReview, recentHeadlines, type ResolvedReview } from './claude-review';

const NOW = new Date('2026-12-10T05:30:00.000Z');
const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;

describe('claudeReviewerConfig', () => {
  it('is off unless the mode is exactly shadow, because every review is paid for', () => {
    expect(claudeReviewerConfig(env({})).mode).toBe('off');
    expect(claudeReviewerConfig(env({ CLAUDE_REVIEWER_MODE: 'active' })).mode).toBe('off');
    expect(claudeReviewerConfig(env({ CLAUDE_REVIEWER_MODE: 'true' })).mode).toBe('off');
    expect(claudeReviewerConfig(env({ CLAUDE_REVIEWER_MODE: ' Shadow ' })).mode).toBe('shadow');
  });

  it('prefers its own key and falls back to the shared one', () => {
    expect(claudeReviewerConfig(env({ ANTHROPIC_API_KEY: 'shared' })).apiKey).toBe('shared');
    expect(claudeReviewerConfig(env({ ANTHROPIC_API_KEY: 'shared', CLAUDE_REVIEWER_API_KEY: 'own' })).apiKey).toBe('own');
    expect(claudeReviewerConfig(env({ CLAUDE_REVIEWER_API_KEY: ' ' })).apiKey).toBeNull();
  });

  it('keeps the default limit when the setting is not a whole number, and honours zero', () => {
    for (const bad of ['', '-1', 'lots', '2.5']) expect(claudeReviewerConfig(env({ CLAUDE_REVIEWER_DAILY_LIMIT: bad })).dailyLimit).toBe(100);
    expect(claudeReviewerConfig(env({ CLAUDE_REVIEWER_DAILY_LIMIT: '0' })).dailyLimit).toBe(0);
  });
});

describe('what Claude is shown', () => {
  const headline = (publishedAt: string) => ({ title: 't', publisher: 'p', publishedAt });

  it('drops headlines from after the decision and stale ones', () => {
    const kept = recentHeadlines([headline('2026-12-10T05:31:00Z'), headline('2026-12-10T05:00:00Z'), headline('2026-12-08T05:00:00Z'), headline('not a date')], NOW);
    expect(kept.map((h) => h.publishedAt)).toEqual(['2026-12-10T05:00:00Z']);
  });

  it('keeps unreadable news distinct from no news', () => {
    const candidate = { symbol: 'NIFTY', plan: null } as unknown as TradeCandidate;
    expect(buildBriefing({ now: NOW, candidate, contributors: [], headlines: null }).headlines).toBeNull();
    expect(buildBriefing({ now: NOW, candidate, contributors: [], headlines: [] }).headlines).toEqual([]);
  });
});

describe('parseReview', () => {
  const good = { verdict: 'WAIT', confidence: 55, summary: ' Mixed. ', supporting: ['a'], opposing: [] };
  const text = (over: object) => JSON.stringify({ ...good, ...over });

  it('reads a complete answer', () => {
    expect(parseReview(text({}))).toEqual({ ...good, summary: 'Mixed.' });
  });

  it.each([{ verdict: 'BUY' }, { confidence: 101 }, { confidence: 0.7 }, { summary: '' }, { supporting: 'a' }, { opposing: [1] }])('refuses %o', (over) => {
    expect(() => parseReview(text(over))).toThrow();
  });

  it('refuses cut-off text', () => {
    expect(() => parseReview('{"verdict":"TRADE"')).toThrow();
    expect(() => parseReview('')).toThrow();
  });
});

describe('compare', () => {
  const row = (claude: string, rules: string, status: string, actualR: number): ResolvedReview => ({ claude, rules, status, actualR });

  it('scores both reviewers over the same setups and leaves operator halts out', () => {
    const c = compare([
      row('TRADE', 'TRADE', 'TARGET_HIT', 3),
      row('REJECT', 'TRADE', 'STOP_HIT', -1),
      row('TRADE', 'REJECT', 'EXPIRED', 0.5),
      row('TRADE', 'HALTED', 'TARGET_HIT', 3),
    ]);
    expect(c.resolved).toBe(3);
    expect(c.enough).toBe(false);
    expect(c.rules).toEqual({ taken: 2, targetHits: 1, avgR: 1, totalR: 2 });
    expect(c.claude).toEqual({ taken: 2, targetHits: 1, avgR: 1.75, totalR: 3.5 });
    expect(c.everySetup.taken).toBe(3);
  });

  it('has no average when nothing was taken', () => {
    expect(compare([]).claude).toEqual({ taken: 0, targetHits: 0, avgR: null, totalR: 0 });
  });
});
