import { describe, expect, it } from 'vitest';
import { aiUsageLine, type AiUsage } from './useAiUsage';

const base: AiUsage = {
  enforced: true,
  exempt: false,
  period: 'day',
  timeZone: 'Asia/Kolkata',
  resetsAt: '2026-12-22T18:30:00.000Z',
  requests: { used: 2, limit: 5, remaining: 3 },
  tokens: { used: 9000, limit: 40000, remaining: 31000 },
  maxTokensPerRequest: 40000,
};

describe('the line under Tara’s input', () => {
  it('shows what the server says is left', () => {
    expect(aiUsageLine(base)).toBe('3 of 5 AI questions left today. Resets at midnight IST.');
  });
  it('shows none left once the day’s tokens are spent, even with requests remaining', () => {
    expect(aiUsageLine({ ...base, tokens: { used: 40500, limit: 40000, remaining: 0 } })).toMatch(/^0 of 5/);
  });
  it('says an admin is not limited, and still shows the count', () => {
    expect(aiUsageLine({ ...base, exempt: true })).toBe('Admin: AI not limited (2 used today)');
  });
  it('without enforcement it reports usage only', () => {
    expect(aiUsageLine({ ...base, enforced: false })).toBe('2 AI questions used today');
  });
  it('says nothing until the server has answered', () => {
    expect(aiUsageLine(undefined)).toBeNull();
  });
});
