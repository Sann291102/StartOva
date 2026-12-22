/**
 * Research fundamentals for NSE/BSE companies, from Dhan.
 *
 * ── WHY DHAN, AND WHAT IT DOES NOT COVER ───────────────────────────────────
 *
 * Research is an Indian-markets surface, and Dhan is the market-data account
 * StartOva already runs (owner decision 2026-12-23: Twelve Data is for forex,
 * not for Research). Dhan's `/data/companyinfo` publishes three sections for
 * one cash-market equity:
 *
 *   CO      company overview: market cap, sector, industry, EPS, EBITDA,
 *           book value per share, dividend yield, 52-week range
 *   RATIOS  P/E, P/B, ROE, ROCE, debt to equity, P/E against the sector,
 *           and the industry's own figures for several of them
 *   SHP     the shareholding pattern
 *
 * It publishes NO financial statements: no profit & loss, balance sheet or
 * cash flow, annual or quarterly. `getStatement` therefore refuses with that
 * reason, and every section built from statements says so on screen rather
 * than borrowing numbers from anywhere else.
 *
 * Read through the market-data bridge (`/instrument`, `/instruments/search`,
 * `/companyinfo`), never Dhan directly: the bridge owns the one Dhan account's
 * rate budget and caches a company's filing for six hours, so every section of
 * a page and every user share one upstream call per company.
 *
 * ── UNITS, AS DHAN SENDS THEM (checked against a live response 2026-12-23) ──
 *
 *   MARKET_CAP, EBITDA      ₹ crore   (RELIANCE: 1671268.53 = ₹16.7 lakh crore)
 *   EPS, BOOK_VALUE, 52W    ₹ per share
 *   DIVIDEND_YIELD, ROE, ROCE, INDUSTRY_OPERATING_MARGIN   percent (0.49 = 0.49%)
 *   PE_RATIO, PB_RATIO, DEBT_TO_EQUITY, PE_TO_SECTOR_PE    plain multiples
 *
 * Crore figures are converted to rupees (× 1e7) because `CompanyStatistics`
 * carries money in currency units. Nothing else is rescaled.
 *
 * Dhan stamps no date on a company-info answer, so `sourceTimestamp` is null
 * and `fetchedAt` is the bridge's own call time — never this process's clock.
 */

import { DHAN_COMPANY_INFO_METRICS, DhanOwnershipProvider } from './dhan.ownership';
import {
  FundamentalsUnavailableError,
  type CompanyProfile,
  type CompanyStatistics,
  type FinancialDataProvider,
  type FinancialStatement,
  type OwnershipBreakdown,
  type PeriodType,
  type Provenance,
  type PublishedRatio,
  type SegmentBreakdown,
  type StatementType,
  type SymbolSearchHit,
} from './fundamentals.contract';

const BRIDGE_URL = (process.env.DHAN_LIVE_URL || 'http://localhost:4600').replace(/\/$/, '');
const TIMEOUT_MS = 6_000;
const CRORE = 1e7;

const NO_STATEMENTS =
  'StartOva has no source for company financial statements yet: Dhan publishes a company overview, ' +
  'ratios and the shareholding pattern, but no profit & loss, balance sheet or cash-flow statements';

/** What the bridge's `/instrument` route answers with. */
interface InstrumentResponse {
  instrument?: {
    symbol?: unknown;
    displayName?: unknown;
    exchange?: unknown;
    exchangeSegment?: unknown;
    instrumentType?: unknown;
    isin?: unknown;
  } | null;
}

/** What the bridge's `/companyinfo` route answers with. */
interface CompanyInfoResponse {
  info?: {
    symbol?: unknown;
    sections?: Record<string, Record<string, unknown>> | null;
    fetchedAt?: unknown;
  } | null;
  fault?: unknown;
  error?: unknown;
}

interface SearchResponse {
  results?: Array<{
    symbol?: unknown;
    name?: unknown;
    exchange?: unknown;
    instrumentType?: unknown;
    isin?: unknown;
  }>;
}

interface CompanyInfo {
  sections: Record<string, Record<string, unknown>>;
  fetchedAt: string;
}

export class DhanFundamentalsProvider implements FinancialDataProvider {
  readonly name = 'dhan';
  private readonly ownership: DhanOwnershipProvider;

  constructor(private readonly bridgeUrl: string = BRIDGE_URL) {
    this.ownership = new DhanOwnershipProvider(bridgeUrl);
  }

  async searchSymbols(query: string, limit: number): Promise<SymbolSearchHit[]> {
    const q = query.trim().slice(0, 40);
    if (!q) return [];
    const bounded = Math.max(1, Math.min(25, Math.trunc(limit) || 15));
    const body = await this.get<SearchResponse>(
      `/instruments/search?q=${encodeURIComponent(q)}&limit=${bounded}`,
      'symbol search',
      '/instruments/search',
    );
    const hits: SymbolSearchHit[] = [];
    for (const row of body.results ?? []) {
      const symbol = text(row.symbol);
      const name = text(row.name);
      const exchange = text(row.exchange);
      if (!symbol || !name || !exchange) continue;
      const instrumentType = text(row.instrumentType);
      hits.push({
        symbol,
        name,
        exchange,
        country: 'India',
        currency: 'INR',
        ...(instrumentType ? { instrumentType } : {}),
      });
    }
    return hits;
  }

  async getProfile(symbol: string): Promise<CompanyProfile> {
    const instrument = await this.equity(symbol);
    const info = await this.companyInfo(instrument.symbol);
    const co = info.sections.CO ?? {};
    const sector = text(co.SECTOR);
    const industry = text(co.INDUSTRY);
    return {
      symbol: instrument.symbol,
      exchange: instrument.exchange,
      name: instrument.name,
      currency: 'INR',
      country: 'India',
      ...(sector ? { sector } : {}),
      ...(industry ? { industry } : {}),
      ...(instrument.isin ? { isin: instrument.isin } : {}),
      provenance: this.provenance(info),
    };
  }

  async getStatistics(symbol: string): Promise<CompanyStatistics> {
    const instrument = await this.equity(symbol);
    const info = await this.companyInfo(instrument.symbol);
    const co = info.sections.CO ?? {};
    const ratios = info.sections.RATIOS ?? {};
    if (!info.sections.CO && !info.sections.RATIOS) {
      throw new FundamentalsUnavailableError(`Dhan published no company overview or ratios for ${instrument.symbol}`);
    }

    const marketCapCr = decimal(co.MARKET_CAP);
    const high = decimal(co.FIFTY_TWO_WEEK_HIGH);
    const low = decimal(co.FIFTY_TWO_WEEK_LOW);
    const dividendYield = decimal(co.DIVIDEND_YIELD);
    const pe = decimal(ratios.PE_RATIO);

    return {
      symbol: instrument.symbol,
      currency: 'INR',
      ...(marketCapCr !== undefined && marketCapCr > 0 ? { marketCap: marketCapCr * CRORE } : {}),
      // Both halves or neither, and only a range that is a range.
      ...(high !== undefined && low !== undefined && high > 0 && low > 0 && high >= low
        ? { fiftyTwoWeekHigh: high, fiftyTwoWeekLow: low }
        : {}),
      ...(dividendYield !== undefined && dividendYield >= 0 ? { dividendYield } : {}),
      ...(pe !== undefined ? { vendorTrailingPe: pe } : {}),
      publishedRatios: publishedRatios(co, ratios),
      provenance: this.provenance(info),
    };
  }

  async getStatement(symbol: string, _type: StatementType, _periodType: PeriodType): Promise<FinancialStatement> {
    // The instrument check first (the bridge's in-memory master, no Dhan
    // call), so a fund or an index says what it is rather than "no source".
    await this.equity(symbol);
    throw new FundamentalsUnavailableError(NO_STATEMENTS);
  }

  async getOwnership(symbol: string): Promise<OwnershipBreakdown> {
    const instrument = await this.equity(symbol);
    return this.ownership.getOwnership(instrument.symbol);
  }

  async getSegments(symbol: string): Promise<SegmentBreakdown[]> {
    await this.equity(symbol);
    throw new FundamentalsUnavailableError(
      'StartOva has no source for business or geographic segments yet: Dhan does not publish them',
    );
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(`${this.bridgeUrl}/health`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      return res.ok;
    } catch {
      return false;
    }
  }

  // ─────────────────────────────── internals ────────────────────────────────

  /**
   * The listing behind `symbol`, refused unless it is a company.
   *
   * An ETF, an index or a commodity future has no company behind it, so it has
   * no profile, ratios, statements or shareholding. Said in those words, which
   * is more useful on screen than a vendor's "not an equity".
   */
  private async equity(symbol: string): Promise<{ symbol: string; name: string; exchange: string; isin: string | null }> {
    const body = await this.get<InstrumentResponse>(
      `/instrument?symbol=${encodeURIComponent(symbol.trim().toUpperCase())}`,
      'instrument lookup',
      '/instrument',
    );
    const meta = body.instrument;
    if (!meta) {
      throw new FundamentalsUnavailableError(`${symbol.toUpperCase()} is not an NSE listing in Dhan's instrument master`);
    }
    const resolved = text(meta.symbol) ?? symbol.toUpperCase();
    const type = text(meta.instrumentType);
    if (type !== 'EQUITY') {
      throw new FundamentalsUnavailableError(notACompany(resolved, type));
    }
    return {
      symbol: resolved,
      name: text(meta.displayName) ?? resolved,
      exchange: text(meta.exchange) ?? 'NSE',
      isin: text(meta.isin),
    };
  }

  private async companyInfo(symbol: string): Promise<CompanyInfo> {
    const body = await this.get<CompanyInfoResponse>(
      `/companyinfo?symbol=${encodeURIComponent(symbol)}&metrics=${DHAN_COMPANY_INFO_METRICS}`,
      'company information',
      '/companyinfo',
    );
    if (body.fault) {
      throw new FundamentalsUnavailableError(
        `the Dhan company-info feed is faulting (${text(body.error) ?? text(body.fault) ?? 'no detail given'})`,
      );
    }
    if (!body.info) {
      const refusal = text(body.error);
      throw new FundamentalsUnavailableError(
        refusal ? `Dhan cannot report on this instrument (${refusal})` : `Dhan published no company information for ${symbol}`,
      );
    }
    const fetchedAt = isoOrNull(text(body.info.fetchedAt));
    if (!fetchedAt) {
      throw new FundamentalsUnavailableError('the Dhan company-info feed answered with no retrieval time');
    }
    const sections: Record<string, Record<string, unknown>> = {};
    for (const [name, section] of Object.entries(body.info.sections ?? {})) {
      if (section && typeof section === 'object' && !Array.isArray(section)) sections[name] = section;
    }
    return { sections, fetchedAt };
  }

  private provenance(info: CompanyInfo): Provenance {
    return { source: this.name, sourceTimestamp: null, fetchedAt: info.fetchedAt };
  }

  /** One bridge GET, with every failure turned into a stated reason. */
  private async get<T>(path: string, what: string, route: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(`${this.bridgeUrl}${path}`, { signal: controller.signal });
    } catch (err) {
      const reason = controller.signal.aborted
        ? `it did not answer within ${TIMEOUT_MS / 1000}s`
        : err instanceof Error
          ? err.message
          : String(err);
      throw new FundamentalsUnavailableError(`the market-data bridge is unreachable (${reason})`);
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 404) {
      throw new FundamentalsUnavailableError(
        `the running market-data bridge has no ${route} route — it needs restarting on the current build`,
      );
    }
    if (!res.ok) {
      throw new FundamentalsUnavailableError(`the market-data bridge returned HTTP ${res.status} for the ${what}`);
    }
    try {
      return (await res.json()) as T;
    } catch {
      throw new FundamentalsUnavailableError(`the market-data bridge returned a ${what} response that is not JSON`);
    }
  }
}

/** Why a listing that is not a company has no company data, in plain words. */
export function notACompany(symbol: string, instrumentType: string | null): string {
  switch (instrumentType) {
    case 'ETF':
      return `${symbol} is an exchange-traded fund, not a company, so it has no company profile, ratios, financial statements or shareholding pattern`;
    case 'INDEX':
      return `${symbol} is a market index, not a company, so it has no company profile, ratios, financial statements or shareholding pattern`;
    case 'COMMODITY_FUT':
      return `${symbol} is a commodity future, not a company, so it has no company profile, ratios, financial statements or shareholding pattern`;
    default:
      return `${symbol} is not a listed company in Dhan's instrument master`;
  }
}

/**
 * Dhan's own figures, each with the industry's figure where Dhan publishes one.
 *
 * Order is the reading order of an Indian results page: valuation, returns,
 * leverage, per-share. A figure Dhan did not send is absent, never zero.
 * Industry-only figures with no company value beside them (current ratio,
 * operating margin) are left out: a comparison with one side missing is not a
 * comparison.
 */
export function publishedRatios(co: Record<string, unknown>, ratios: Record<string, unknown>): PublishedRatio[] {
  const out: PublishedRatio[] = [];
  const push = (
    key: string,
    label: string,
    value: number | undefined,
    unit: PublishedRatio['unit'],
    industryValue?: number,
  ) => {
    if (value === undefined) return;
    out.push({ key, label, value, unit, ...(industryValue !== undefined ? { industryValue } : {}) });
  };

  push('pe', 'P/E', decimal(ratios.PE_RATIO), 'multiple');
  push('pe_to_sector_pe', 'P/E ÷ sector P/E', decimal(ratios.PE_TO_SECTOR_PE), 'multiple');
  push('pb', 'P/B', decimal(ratios.PB_RATIO), 'multiple', decimal(ratios.INDUSTRY_PB_RATIO));
  push('roe', 'Return on equity', decimal(ratios.ROE), 'percent');
  push('roce', 'Return on capital employed', decimal(ratios.ROCE), 'percent');
  push('debt_to_equity', 'Debt to equity', decimal(ratios.DEBT_TO_EQUITY), 'multiple', decimal(ratios.INDUSTRY_DEBT_TO_EQUITY));
  push('dividend_yield', 'Dividend yield', decimal(co.DIVIDEND_YIELD), 'percent', decimal(ratios.INDUSTRY_DIVIDEND_YIELD));
  push('eps', 'Earnings per share', decimal(co.EPS), 'currency', decimal(ratios.INDUSTRY_EPS));
  push('book_value_per_share', 'Book value per share', decimal(co.BOOK_VALUE), 'currency');
  const ebitdaCr = decimal(co.EBITDA);
  push('ebitda', 'EBITDA', ebitdaCr !== undefined ? ebitdaCr * CRORE : undefined, 'currency');
  return out;
}

/** A plain decimal string (or finite number) as a number; anything else absent.
 *  Validated before conversion because `Number('')` is 0. */
function decimal(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!/^-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

function text(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function isoOrNull(value: string | null): string | null {
  if (value === null) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}
