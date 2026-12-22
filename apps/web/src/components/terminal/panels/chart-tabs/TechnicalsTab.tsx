'use client';

import { CandleLoader } from '@startova/ui';
import { instrumentBySymbol } from '@/lib/instruments/catalog';
import { useTechnicals, type TechnicalsQuery } from '@/lib/research/technicals';
import { DataUnavailable } from '@/components/research/DataUnavailable';
import { TechnicalsReportView } from '@/components/research/TechnicalsReportView';

/**
 * Trade screen Technicals tab. The same server report Research shows
 * (`GET /research/:symbol/technicals`), so the two screens can never disagree
 * about an average, and nothing is computed in the browser. Readings are on
 * complete daily bars; the live price stays in the header above.
 */

/** Which source prices the instrument, or null when no daily source exists. */
export function technicalsMarketFor(symbol: string): TechnicalsQuery['market'] | null {
  const ref = instrumentBySymbol(symbol);
  if (!ref || ref.candleSource === 'dhan') return 'india';
  if (ref.candleSource === 'binance') return 'crypto';
  if (ref.candleSource === 'twelvedata' && ref.assetClass === 'equity') return 'us';
  return null;
}

export function TechnicalsTab({ symbol }: { symbol: string }) {
  const market = technicalsMarketFor(symbol);
  const q = useTechnicals(market ? symbol : '', { market: market ?? undefined });

  if (!market) {
    return (
      <div className="p-3">
        <DataUnavailable title="Technicals unavailable" reason={`StartOva has no daily candle source for ${symbol} yet, so no technicals are shown for it.`} />
      </div>
    );
  }

  return (
    <div className="p-3">
      {q.isPending && (
        <div className="flex justify-center py-8">
          <CandleLoader size="sm" label={`Loading technicals for ${symbol}`} />
        </div>
      )}
      {q.isError && (
        <DataUnavailable
          title="Technicals unavailable"
          reason={q.error instanceof Error ? q.error.message : 'The technicals request could not be completed.'}
        />
      )}
      {q.data && <TechnicalsReportView report={q.data} compact />}
    </div>
  );
}
