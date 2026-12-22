import { describe, expect, it } from 'vitest';
import { asQuotaExhausted, formatResetIst, parseSseChunk, quotaExhaustedMessage, shouldPreferChat } from './chatClient';

describe('shouldPreferChat', () => {
  it('routes educational and analytical questions directly to Tara chat', () => {
    expect(shouldPreferChat('what is a fair value gap', 'analysis')).toBe(true);
    expect(shouldPreferChat('Why is NIFTY weak while Bank NIFTY holds up?', 'analysis')).toBe(true);
    expect(shouldPreferChat('compare IT and Pharma breadth', 'analysis')).toBe(true);
  });

  it('does not redirect commands or refusals', () => {
    expect(shouldPreferChat('open research', 'command')).toBe(false);
    expect(shouldPreferChat('should I buy NIFTY?', 'refusal')).toBe(false);
  });
});

describe('parseSseChunk', () => {
  it('reassembles events split across TCP chunks and handles CRLF', () => {
    const first = parseSseChunk('', 'event: meta\r\ndata: {"conversationId":"c1"}\r\n\r\nevent: tok');
    expect(first.events).toEqual([{ event: 'meta', data: { conversationId: 'c1' } }]);

    const second = parseSseChunk(first.remainder, 'en\r\ndata: {"delta":"hello "}\r\n\r\n');
    expect(second.events).toEqual([{ event: 'token', data: { delta: 'hello ' } }]);
    expect(second.remainder).toBe('');
  });
});

describe('the daily AI allowance refusal (429 ai_quota_exhausted)', () => {
  const body = {
    statusCode: 429,
    code: 'ai_quota_exhausted',
    message: "You have used today's 5 AI requests.",
    metric: 'requests',
    limit: 5,
    used: 5,
    resetsAt: '2026-12-22T18:30:00.000Z',
  };

  it('reads the server body, and only that body', () => {
    expect(asQuotaExhausted(body)).toEqual({ metric: 'requests', limit: 5, used: 5, resetsAt: '2026-12-22T18:30:00.000Z' });
    // The per-minute throttle's 429 has no code: it stays "rate limited".
    expect(asQuotaExhausted({ statusCode: 429, message: 'ThrottlerException: Too Many Requests' })).toBeNull();
    expect(asQuotaExhausted({ ...body, limit: 'five' })).toBeNull();
    expect(asQuotaExhausted(null)).toBeNull();
    expect(asQuotaExhausted('nope')).toBeNull();
  });

  it('says when it resets, in India time, with the server numbers', () => {
    const q = asQuotaExhausted(body)!;
    expect(formatResetIst(q.resetsAt)).toMatch(/^12:00\s?am IST$/i);
    const msg = quotaExhaustedMessage(q);
    expect(msg).toContain("all 5 of today's AI questions");
    expect(msg).toMatch(/resets at 12:00\s?am IST/i);
    expect(quotaExhaustedMessage({ ...q, metric: 'tokens', limit: 40000 })).toContain('40,000 tokens');
  });

  it('parses the SSE error event that carries the same body', () => {
    const { events } = parseSseChunk('', `event: error\ndata: ${JSON.stringify(body)}\n\n`);
    expect(events[0].event).toBe('error');
    expect(asQuotaExhausted(events[0].data)?.limit).toBe(5);
  });
});
