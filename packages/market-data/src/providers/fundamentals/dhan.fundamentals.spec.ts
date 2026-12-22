/**
 * Dhan as the Research fundamentals source (owner decision 2026-12-23).
 *
 * The bridge is stubbed by route. The company-info body below is a REAL Dhan
 * answer for RELIANCE, captured through Claude's isolated bridge on
 * 2026-12-23; it is used here only to pin the field names and units, not as
 * data shown to anyone.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DhanFundamentalsProvider, publishedRatios } from './dhan.fundamentals';
import { FundamentalsUnavailableError } from './fundamentals.contract';
import { resolveFinancialDataProvider } from './index';

const BRIDGE = 'http://bridge.test:4600';
const FETCHED_AT = '2026-12-22T21:30:57.893Z';

const RELIANCE_SECTIONS = {
  CO: {
    MARKET_CAP: '1671268.532167',
    INDUSTRY: 'Petroleum Products',
    SECTOR: 'Energy',
    DIVIDEND_YIELD: '0.49',
    EPS: '59.69',
    EBITDA: '207911',
    BOOK_VALUE: '697.88',
    FIFTY_TWO_WEEK_HIGH: '1611.8',
    FIFTY_TWO_WEEK_LOW: '1152.2',
  },
  RATIOS: {
    PE_RATIO: '17.5',
    PB_RATIO: '1.77',
    DEBT_TO_EQUITY: '0.44',
    PE_TO_SECTOR_PE: '1.3534416086620262',
    ROE: '8.8',
    ROCE: '9.18',
    INDUSTRY_EPS: '56.96',
    INDUSTRY_DEBT_TO_EQUITY: '0.48',
    INDUSTRY_PB_RATIO: '1.11',
    INDUSTRY_CURRENT_RATIO: '1.73',
    INDUSTRY_DIVIDEND_YIELD: '2.5',
    INDUSTRY_OPERATING_MARGIN: '10.13',
  },
  SHP: {
    PROMOTER_HOLDING: '50.44',
    DII_HOLDING: '21.72',
    CHANGE_IN_DII_HOLDING: '0.5299999999999976',
    FII_HOLDING: '16.67',
    CHANGE_IN_FII_HOLDING: '-0.5299999999999976',
    PUBLIC_HOLDING: '8.67',
  },
};

const INSTRUMENTS: Record<string, unknown> = {
  RELIANCE: { symbol: 'RELIANCE', displayName: 'Reliance Industries', exchange: 'NSE', exchangeSegment: 'NSE_EQ', instrumentType: 'EQUITY', isin: 'INE002A01018' },
  NIFTYBEES: { symbol: 'NIFTYBEES', displayName: 'Nippon India ETF Nifty 50 BeES', exchange: 'NSE', exchangeSegment: 'NSE_EQ', instrumentType: 'ETF', isin: null },
  NIFTY: { symbol: 'NIFTY', displayName: 'Nifty 50', exchange: 'NSE', exchangeSegment: 'IDX_I', instrumentType: 'INDEX', isin: null },
};

interface Stub {
  calls: string[];
}

/** Route the bridge: instruments from the table, company info from `companyInfo`. */
function bridge(options: { companyInfo?: unknown; status?: number; search?: unknown } = {}): Stub {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      calls.push(`${url.pathname}${url.search}`);
      const status = options.status ?? 200;
      let body: unknown = {};
      if (url.pathname === '/instrument') body = { instrument: INSTRUMENTS[url.searchParams.get('symbol') ?? ''] ?? null };
      if (url.pathname === '/companyinfo') {
        body = options.companyInfo ?? { info: { symbol: 'RELIANCE', sections: RELIANCE_SECTIONS, fetchedAt: FETCHED_AT } };
      }
      if (url.pathname === '/instruments/search') body = options.search ?? { results: [] };
      return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
    }),
  );
  return { calls };
}

const provider = () => new DhanFundamentalsProvider(BRIDGE);

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.RESEARCH_FUNDAMENTALS_PROVIDER;
});

describe('the company profile and statistics', () => {
  it('builds the profile from the instrument master and Dhan\'s company overview', async () => {
    bridge();
    const profile = await provider().getProfile('reliance');
    expect(profile).toMatchObject({
      symbol: 'RELIANCE',
      exchange: 'NSE',
      name: 'Reliance Industries',
      currency: 'INR',
      country: 'India',
      sector: 'Energy',
      industry: 'Petroleum Products',
      isin: 'INE002A01018',
    });
    // Dhan dates nothing; the bridge's call time travels, never "now".
    expect(profile.provenance).toEqual({ source: 'dhan', sourceTimestamp: null, fetchedAt: FETCHED_AT });
  });

  it('converts crore to rupees and passes per-share and percent figures through unchanged', async () => {
    bridge();
    const stats = await provider().getStatistics('RELIANCE');
    expect(stats.marketCap).toBeCloseTo(1671268.532167e7, 0);
    expect(stats.fiftyTwoWeekHigh).toBe(1611.8);
    expect(stats.fiftyTwoWeekLow).toBe(1152.2);
    expect(stats.dividendYield).toBe(0.49);
    expect(stats.vendorTrailingPe).toBe(17.5);
    expect(stats.enterpriseValue).toBeUndefined();
    expect(stats.sharesOutstanding).toBeUndefined();
  });

  it('publishes Dhan\'s ratios with the industry figure beside each one Dhan pairs', async () => {
    bridge();
    const stats = await provider().getStatistics('RELIANCE');
    expect(stats.publishedRatios?.map((r) => r.key)).toEqual([
      'pe', 'pe_to_sector_pe', 'pb', 'roe', 'roce', 'debt_to_equity', 'dividend_yield', 'eps', 'book_value_per_share', 'ebitda',
    ]);
    const byKey = new Map(stats.publishedRatios?.map((r) => [r.key, r]));
    expect(byKey.get('pb')).toEqual({ key: 'pb', label: 'P/B', value: 1.77, unit: 'multiple', industryValue: 1.11 });
    expect(byKey.get('roe')).toEqual({ key: 'roe', label: 'Return on equity', value: 8.8, unit: 'percent' });
    expect(byKey.get('eps')?.industryValue).toBe(56.96);
    expect(byKey.get('ebitda')?.value).toBeCloseTo(207911e7, 0);
  });

  it('leaves an unreadable figure absent instead of turning it into zero', () => {
    const out = publishedRatios({ EPS: '', BOOK_VALUE: '-', EBITDA: 'n/a' }, { PE_RATIO: 'None', ROE: '0', PB_RATIO: ' ' });
    // A real zero is kept; empty, dash, "None" and text are not numbers.
    expect(out).toEqual([{ key: 'roe', label: 'Return on equity', value: 0, unit: 'percent' }]);
  });

  it('makes one company-info read per company, shared by profile, statistics and ownership', async () => {
    const { calls } = bridge();
    const p = provider();
    await p.getProfile('RELIANCE');
    await p.getStatistics('RELIANCE');
    await p.getOwnership('RELIANCE');
    const infoUrls = new Set(calls.filter((c) => c.startsWith('/companyinfo')));
    expect([...infoUrls]).toEqual(['/companyinfo?symbol=RELIANCE&metrics=CO,RATIOS,SHP']);
  });

  it('reads the shareholding pattern from the same answer', async () => {
    bridge();
    const own = await provider().getOwnership('RELIANCE');
    expect(own.categories.map((c) => [c.holder, c.percent])).toEqual([
      ['Promoters', 50.44],
      ['Domestic institutions', 21.72],
      ['Foreign institutions', 16.67],
      ['Public', 8.67],
    ]);
    expect(own.provenance.source).toBe('dhan');
  });
});

describe('what it refuses, in words a reader can act on', () => {
  it('says an ETF is a fund, not a company, and never asks Dhan for company info', async () => {
    const { calls } = bridge();
    const p = provider();
    for (const read of [() => p.getProfile('NIFTYBEES'), () => p.getStatistics('NIFTYBEES'), () => p.getOwnership('NIFTYBEES')]) {
      await expect(read()).rejects.toThrow(/NIFTYBEES is an exchange-traded fund, not a company/);
    }
    expect(calls.some((c) => c.startsWith('/companyinfo'))).toBe(false);
  });

  it('says a fund is a fund on the statements too', async () => {
    bridge();
    await expect(provider().getStatement('NIFTYBEES', 'income', 'annual')).rejects.toThrow(/NIFTYBEES is an exchange-traded fund/);
  });

  it('says an index is an index', async () => {
    bridge();
    await expect(provider().getProfile('NIFTY')).rejects.toThrow(/NIFTY is a market index, not a company/);
  });

  it('says a symbol that is not in the instrument master is not an NSE listing', async () => {
    bridge();
    await expect(provider().getProfile('ZZZNOPE')).rejects.toThrow(/ZZZNOPE is not an NSE listing/);
  });

  it('says plainly that there is no statement source, for every statement and period', async () => {
    const { calls } = bridge();
    for (const type of ['income', 'balance', 'cash_flow'] as const) {
      for (const period of ['annual', 'quarterly'] as const) {
        const read = provider().getStatement('RELIANCE', type, period);
        await expect(read).rejects.toBeInstanceOf(FundamentalsUnavailableError);
        await expect(provider().getStatement('RELIANCE', type, period)).rejects.toThrow(
          /no source for company financial statements yet: Dhan publishes .* but no profit & loss, balance sheet or cash-flow statements/,
        );
      }
    }
    // Only the instrument master is read; Dhan is never asked for a section it has no source for.
    expect(calls.every((c) => c.startsWith('/instrument?'))).toBe(true);
    await expect(provider().getSegments('RELIANCE')).rejects.toThrow(/no source for business or geographic segments/);
  });

  it('names a bridge that predates the route', async () => {
    bridge({ status: 404 });
    await expect(provider().searchSymbols('rel', 10)).rejects.toThrow(/no \/instruments\/search route — it needs restarting/);
  });

  it('reports a faulting company-info feed as an outage, not as missing data', async () => {
    bridge({ companyInfo: { info: null, fault: 'rate-limit', error: 'Dhan rate limit' } });
    await expect(provider().getStatistics('RELIANCE')).rejects.toThrow(/company-info feed is faulting \(Dhan rate limit\)/);
  });

  it('refuses an answer with no retrieval time rather than stamping one', async () => {
    bridge({ companyInfo: { info: { symbol: 'RELIANCE', sections: RELIANCE_SECTIONS } } });
    await expect(provider().getProfile('RELIANCE')).rejects.toThrow(/no retrieval time/);
  });

  it('refuses statistics when Dhan sent neither an overview nor ratios', async () => {
    bridge({ companyInfo: { info: { symbol: 'RELIANCE', sections: { SHP: RELIANCE_SECTIONS.SHP }, fetchedAt: FETCHED_AT } } });
    await expect(provider().getStatistics('RELIANCE')).rejects.toThrow(/no company overview or ratios/);
  });
});

describe('symbol search', () => {
  it('maps the bridge\'s instrument search and bounds the page', async () => {
    const { calls } = bridge({
      search: {
        results: [
          { symbol: 'RELIANCE', name: 'Reliance Industries', exchange: 'NSE', instrumentType: 'EQUITY' },
          { symbol: '', name: 'blank symbol is dropped', exchange: 'NSE' },
        ],
      },
    });
    const hits = await provider().searchSymbols('  rel  ', 500);
    expect(hits).toEqual([
      { symbol: 'RELIANCE', name: 'Reliance Industries', exchange: 'NSE', country: 'India', currency: 'INR', instrumentType: 'EQUITY' },
    ]);
    expect(calls).toEqual(['/instruments/search?q=rel&limit=25']);
  });

  it('does not call the bridge for an empty query', async () => {
    const { calls } = bridge();
    expect(await provider().searchSymbols('   ', 10)).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe('provider selection', () => {
  it('defaults to Dhan; Twelve Data is chosen only by name', () => {
    delete process.env.RESEARCH_FUNDAMENTALS_PROVIDER;
    expect(resolveFinancialDataProvider().name).toBe('dhan');
    expect(resolveFinancialDataProvider('twelvedata').name).toBe('twelvedata');
    expect(() => resolveFinancialDataProvider('nope')).toThrow(FundamentalsUnavailableError);
  });
});
