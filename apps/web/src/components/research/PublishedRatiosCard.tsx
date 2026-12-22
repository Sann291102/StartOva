'use client';

import { Card } from '@startova/ui';
import type { PublishedRatio, ResearchOverview, ResearchSection } from '@/lib/research/types';
import { asOf, compactMoney, multiple, percent } from '@/lib/research/format';
import { SourceLine } from './DataUnavailable';

/**
 * The company's ratios as the data provider (Dhan) publishes them, each beside
 * the provider's industry figure where it publishes one.
 *
 * Labelled as the provider's numbers on purpose. StartOva's own ratios, with
 * their formulas, are computed from financial statements in the card below;
 * the two are never mixed, so a reader always knows whose number they read.
 * Renders nothing when the provider published no ratios: the overview header
 * already says why company data is missing.
 */
export function PublishedRatiosCard({ overview }: { overview: ResearchSection<ResearchOverview> }) {
  if (!overview.available) return null;
  const { statistics } = overview.data;
  const rows = statistics.publishedRatios ?? [];
  if (rows.length === 0) return null;
  const currency = statistics.currency;
  const hasIndustry = rows.some((r) => r.industryValue !== undefined);

  return (
    <Card title="Published ratios" subtitle={`· as published by ${statistics.provenance.source}`}>
      <div data-testid="published-ratios" className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border text-left text-[10px] font-semibold uppercase tracking-wide text-faint">
              <th scope="col" className="px-3 py-2">Measure</th>
              <th scope="col" className="px-3 py-2 text-right">Company</th>
              {hasIndustry && <th scope="col" className="px-3 py-2 text-right">Industry</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {rows.map((r) => (
              <tr key={r.key} data-testid={`published-ratio-${r.key}`}>
                <th scope="row" className="px-3 py-1.5 text-left font-normal text-text">{r.label}</th>
                <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums text-text">{format(r, r.value, currency)}</td>
                {hasIndustry && (
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums text-muted">
                    {r.industryValue !== undefined ? format(r, r.industryValue, currency) : <span className="text-faint">not published</span>}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SourceLine
        className="mt-2"
        source={statistics.provenance.source}
        sourceTimestamp={asOf(statistics.provenance.sourceTimestamp)}
        fetchedAt={asOf(statistics.provenance.fetchedAt)}
      />
    </Card>
  );
}

function format(r: PublishedRatio, value: number, currency: string): string {
  if (r.unit === 'percent') return percent(value);
  if (r.unit === 'currency') return compactMoney(value, currency);
  return multiple(value);
}
