import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_TOKENS_PER_REQUEST,
  FREE_DEFAULT_LIMITS,
  isIstMetric,
  istDayKey,
  maxTokensPerRequest,
  nextIstMidnight,
  quotaEnforced,
  resolveLimits,
} from './ai-usage.limits';

describe('the AI allowance day is the Indian business day', () => {
  it('rolls over at midnight IST (18:30 UTC), not at UTC midnight', () => {
    expect(istDayKey(new Date('2026-12-22T18:29:59.999Z'))).toBe('2026-12-22');
    expect(istDayKey(new Date('2026-12-22T18:30:00.000Z'))).toBe('2026-12-23');
    // 03:00 UTC is 08:30 IST the same day.
    expect(istDayKey(new Date('2026-12-22T03:00:00Z'))).toBe('2026-12-22');
    // 20:00 UTC on the 31st is already 1 January in India.
    expect(istDayKey(new Date('2026-12-31T20:00:00Z'))).toBe('2027-01-01');
  });

  it('reports the next IST midnight as the reset time', () => {
    expect(nextIstMidnight(new Date('2026-12-22T03:00:00Z')).toISOString()).toBe('2026-12-22T18:30:00.000Z');
    expect(nextIstMidnight(new Date('2026-12-22T18:30:00Z')).toISOString()).toBe('2026-12-23T18:30:00.000Z');
    expect(nextIstMidnight(new Date('2026-12-31T20:00:00Z')).toISOString()).toBe('2027-01-01T18:30:00.000Z');
  });

  it('only the AI metrics use the IST day', () => {
    expect(isIstMetric('ai.requests')).toBe(true);
    expect(isIstMetric('ai.tokens')).toBe(true);
    expect(isIstMetric('ai_requests')).toBe(false);
    expect(isIstMetric('sentinel_requests')).toBe(false);
  });
});

describe('limits come from the plans, then the free plan, then the built-in Free defaults', () => {
  const free = [
    { capability: 'ai_assistant', quotaLimit: 5 },
    { capability: 'ai_tokens', quotaLimit: 40_000 },
  ];
  const intelligence = [
    { capability: 'sentinel', quotaLimit: 500 },
    { capability: 'ai_assistant', quotaLimit: 50 },
    { capability: 'ai_tokens', quotaLimit: 250_000 },
  ];

  it('a customer with no plan gets the free plan grants', () => {
    expect(resolveLimits([], free)).toEqual({ requests: 5, tokens: 40_000 });
  });

  it('an Intelligence customer gets 50 requests and 250,000 tokens', () => {
    expect(resolveLimits(intelligence, free)).toEqual({ requests: 50, tokens: 250_000 });
  });

  it('two plans: the better limit wins, never the lower', () => {
    const lower = [{ capability: 'ai_assistant', quotaLimit: 10 }];
    expect(resolveLimits([...lower, ...intelligence], free).requests).toBe(50);
  });

  it('a plan without AI grants (an add-on) falls back to Free', () => {
    expect(resolveLimits([{ capability: 'paper_autopilot', quotaLimit: null }], free)).toEqual({
      requests: 5,
      tokens: 40_000,
    });
  });

  it('with no free plan in the database, the built-in Free defaults (owner D4) apply', () => {
    expect(resolveLimits([], [])).toEqual({ requests: FREE_DEFAULT_LIMITS.requests, tokens: FREE_DEFAULT_LIMITS.tokens });
    expect(FREE_DEFAULT_LIMITS).toEqual({ requests: 5, tokens: 40_000 });
  });
});

describe('switches', () => {
  it('AI_QUOTA_ENFORCED is on unless explicitly off', () => {
    expect(quotaEnforced({})).toBe(true);
    expect(quotaEnforced({ AI_QUOTA_ENFORCED: 'on' })).toBe(true);
    expect(quotaEnforced({ AI_QUOTA_ENFORCED: 'garbage' })).toBe(true);
    for (const off of ['off', 'false', '0', 'no', ' OFF ']) expect(quotaEnforced({ AI_QUOTA_ENFORCED: off })).toBe(false);
  });

  it('AI_MAX_TOKENS_PER_REQUEST accepts a positive integer, else 40,000', () => {
    expect(DEFAULT_MAX_TOKENS_PER_REQUEST).toBe(40_000);
    expect(maxTokensPerRequest({})).toBe(40_000);
    expect(maxTokensPerRequest({ AI_MAX_TOKENS_PER_REQUEST: '12000' })).toBe(12_000);
    for (const bad of ['0', '-5', '1.5', 'abc']) expect(maxTokensPerRequest({ AI_MAX_TOKENS_PER_REQUEST: bad })).toBe(40_000);
  });
});
