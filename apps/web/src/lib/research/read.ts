import type { CompanyStatistics, PublishedRatio } from './types';

const NAMES: Record<string, string> = { pe: 'Price to earnings', pb: 'Price to book', roe: 'Return on equity', roce: 'Return on capital', debt_to_equity: 'Debt to equity', dividend_yield: 'Dividend yield' };

/**
 * What the published ratios say against the industry figure of the same source.
 * Only "above", "below" and "equal": no verdict, no score, no outlook.
 */
export function readRatios(ratios: readonly PublishedRatio[] | undefined, source: string): string[] {
  const sector = ratios?.find((r) => r.key === 'pe_to_sector_pe');
  const side = (value: number, other: number) => (Math.abs(value - other) <= Math.abs(other) * 0.01 ? 'about equal to' : value > other ? 'above' : 'below');
  const lines = (ratios ?? [])
    .filter((r): r is PublishedRatio & { industryValue: number } => r.industryValue !== undefined && r.unit !== 'currency')
    .map((r) => `${NAMES[r.key] ?? r.label} is ${side(r.value, r.industryValue)} the industry figure ${source} publishes.`);
  return sector ? [`Price to earnings is ${side(sector.value, 1)} the sector figure ${source} publishes.`, ...lines] : lines;
}

/** The name of a source as it writes itself. */
export const sourceName = (id: string) => ({ dhan: 'Dhan', twelvedata: 'Twelve Data', nse: 'NSE' })[id.toLowerCase()] ?? id;

export const ratioOf = (s: CompanyStatistics | undefined, ...keys: string[]) => s?.publishedRatios?.find((r) => keys.includes(r.key));
