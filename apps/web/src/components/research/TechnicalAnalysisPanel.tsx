'use client';

import { Card, CandleLoader } from '@startova/ui';
import { useTechnicals } from '@/lib/research/technicals';
import { DataUnavailable } from './DataUnavailable';
import { TechnicalsReportView } from './TechnicalsReportView';

/**
 * Research technicals. Everything is computed on the server from complete daily
 * bars (`GET /research/:symbol/technicals`) with the same indicator code
 * Intelligence and the paper agents use; this panel only renders it.
 */
export function TechnicalAnalysisPanel({ symbol, exchange }: { symbol: string; exchange?: string }) {
  const q = useTechnicals(symbol, { exchange });

  return (
    <Card title="Technical analysis" subtitle="· from complete daily candles, each value labelled">
      {q.isPending && (
        <div className="flex justify-center py-10">
          <CandleLoader size="sm" label={`Loading technicals for ${symbol}`} />
        </div>
      )}
      {q.isError && (
        <DataUnavailable
          title="Technical analysis unavailable"
          reason={q.error instanceof Error ? q.error.message : 'The technicals request could not be completed.'}
        />
      )}
      {q.data && <TechnicalsReportView report={q.data} />}
    </Card>
  );
}
