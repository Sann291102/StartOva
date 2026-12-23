import { describe, expect, it } from 'vitest';
import { withoutAdvice } from './research-analysis.service';

const FACT = 'Revenue grew from ₹1,200 crore in FY2025 to ₹1,340 crore in FY2026.';

describe('withoutAdvice', () => {
  it('leaves a factual summary exactly as it was', () => {
    const sections = [{ heading: 'Growth', body: `${FACT} Net profit rose 4.5% over the same period.` }];
    expect(withoutAdvice(sections)).toEqual(sections);
  });

  it('drops the sentence that tells the reader to trade and says so', () => {
    const [s] = withoutAdvice([{ heading: 'Growth', body: `${FACT} You should buy this stock now.` }]);
    expect(s.body).toContain(FACT);
    expect(s.body).not.toMatch(/buy/i);
    expect(s.body).toMatch(/left out/);
  });

  it('keeps the heading but no text when everything was advice', () => {
    const [s] = withoutAdvice([{ heading: 'Key Takeaway', body: 'I recommend this stock. Buy it before the results.' }]);
    expect(s.heading).toBe('Key Takeaway');
    expect(s.body).not.toMatch(/recommend|buy/i);
  });
});
