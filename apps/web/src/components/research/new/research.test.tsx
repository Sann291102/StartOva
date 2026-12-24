import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DhanCandle } from '@/lib/dhanLiveFeed';
import { place } from '@/lib/research/groups';
import { readRatios } from '@/lib/research/read';
import { RESEARCH_SECTIONS } from '@/lib/research/sections';
import type { CompanyStatistics, PublishedRatio, ResearchStatement } from '@/lib/research/types';
import { fromStart } from './Compare';
import { Check, PublishedRows, Statement } from './FinancialsTab';
import { period } from './PriceTab';
import { match } from './ResearchSearch';

/** What the Research pages say about figures. Absence is written out, never filled in. */
const text = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const from = { source: 'test', sourceTimestamp: null, fetchedAt: '2026-12-24T05:00:00Z' };
const ratio = (key: string, value: number, industryValue?: number, unit: PublishedRatio['unit'] = 'multiple'): PublishedRatio => ({ key, label: key.toUpperCase(), value, unit, ...(industryValue === undefined ? {} : { industryValue }) });

it('every older section has a place in the six groups', () => {
  for (const { key } of RESEARCH_SECTIONS) expect(place(key, null).group, key).toBeTruthy();
  expect(place('valuation', null)).toEqual({ group: 'financials', view: 'valuation' });
  expect(place('ownership', null).group).toBe('people');
  expect([place(null, null), place('nonsense', null)]).toEqual(Array(2).fill({ group: 'summary', view: null }));
});

describe('published ratios', () => {
  it('never shows the figure of the company as the figure of its industry', () => {
    const out = text(<PublishedRows symbol="TESTONE" statistics={{ currency: 'INR', provenance: from, publishedRatios: [ratio('pe', 18.4), ratio('pb', 2.31, 2.6)] } as CompanyStatistics} />);
    expect(out).toContain('|PE|18.40×|Not reported|');
    expect(out).toContain('|PB|2.31×|2.60×|');
  });

  it('are read as above, below or equal, without a verdict', () => {
    const lines = readRatios([ratio('pe', 18.4), ratio('pe_to_sector_pe', 1.09), ratio('pb', 2.31, 2.6), ratio('debt_to_equity', 0.44, 0.441), ratio('eps', 5, 6, 'currency')], 'Dhan');
    expect(lines).toEqual([
      'Price to earnings is above the sector figure Dhan publishes.',
      'Price to book is below the industry figure Dhan publishes.',
      'Debt to equity is about equal to the industry figure Dhan publishes.',
    ]);
    expect(readRatios(undefined, 'Dhan')).toEqual([]);
  });
});

describe('a statement', () => {
  const fact = (metric: string, value: number, basis: 'reported' | 'derived' = 'reported') => [metric, { metric, value, currency: 'INR', basis, provenance: from }] as const;
  const of = (year: number, ...facts: Array<ReturnType<typeof fact>>) => ({ fiscalYear: year, periodEnd: `${year}-03-31`, periodType: 'annual' as const, currency: 'INR', facts: Object.fromEntries(facts) });
  const data = { statement: { statementType: 'income', periodType: 'annual', symbol: 'TESTONE', periods: [of(2026, fact('revenue', 5e9), fact('net_income', -2e8), fact('eps_basic', -1.5)), of(2025, fact('revenue', 4e9, 'derived'))] }, reconciliation: null } as ResearchStatement;

  it('writes out what is missing, puts a loss in brackets and leaves per-share figures whole', () => {
    const out = text(<Statement data={data} type="income" symbol="TESTONE" />);
    expect(out).toContain('INR crore');
    expect(out).toMatch(/\|500\.00\|400\.00\| \*\|/);
    expect(out).toMatch(/\|\(20\.00\)\|Not reported\|/);
    expect(out).toContain('(1.50)');
    expect(out).toContain('worked out by StartOva');
    expect(out).not.toMatch(/\|0(\.00)?\|/);
  });

  it('shows a difference in a balance sheet and never puts it right', () => {
    const check = { periodEnd: '2026-03-31', balanced: false, totalAssets: 100, totalLiabilities: 60, totalEquity: 30, difference: 10, differenceBps: 1000, currency: 'INR' };
    expect(text(<Check check={check} />)).toContain('does not add up: 10.00 INR, 10.00% of assets');
    expect(text(<Check check={{ ...check, balanced: true, difference: 0 }} />)).toContain('adds up');
    expect(text(<Check check={{ ...check, difference: null, reason: 'total equity was not published' }} />)).toContain('could not be performed: total equity was not published');
  });
});

describe('prices over time', () => {
  const DAY = 86_400_000;
  const start = Date.parse('2026-10-01T00:00:00+05:30');
  const candles = (closes: number[], from = 0): DhanCandle[] => closes.map((close, i) => ({ timestamp: start + (from + i) * DAY, open: close, close, high: close + 1, low: close - 1, volume: 1 }));

  it('measures from the last close before the period', () => {
    const p = period(candles([100, 200, 110, 90, 120]), 3)!;
    expect(p.change).toBeCloseTo(-40);
    expect([p.high, p.low]).toEqual([121, 89]);
  });
  it('says nothing about a period the history does not reach', () => {
    expect(period(candles([100, 110]), 30)).toBeNull();
    expect(period([], 7)).toBeNull();
  });
  it('compares only from a day all of them have', () => {
    const { days, lines } = fromStart([candles([50, 100, 110, 120]), candles([20, 30, 10], 1), []], 90);
    expect(days).toHaveLength(3);
    expect(lines.map((l) => l.map(Math.round))).toEqual([[0, 10, 20], [0, 50, -50], []]);
    expect(fromStart([[], []], 90)).toEqual({ days: [], lines: [[], []] });
  });
});

it('finds a name by symbol first, then by the words of the name', () => {
  const names = [['TCS', 'Tata Consultancy Services'], ['TATASTEEL', 'Tata Steel'], ['SAIL', 'Steel Authority of India'], ['M&M', 'Mahindra & Mahindra']].map(([symbol, name]) => ({ symbol: symbol!, name: name! }));
  const found = (w: string) => match(w, names).map((h) => h.symbol);
  expect(found('tcs')).toEqual(['TCS']);
  expect(found('tata')).toEqual(['TATASTEEL', 'TCS']);
  expect(found('steel')).toEqual(['SAIL', 'TATASTEEL']);
  expect(found('  ')).toEqual([]);
  expect(found('m&m')).toEqual(['M&M']);
});
