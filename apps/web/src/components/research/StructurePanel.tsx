'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CandleLoader, buttonClasses } from '@startova/ui';
import { useIntelligenceAccess } from '@/lib/intelligence/api';
import type { BoardSide } from '@/lib/intelligence/model';
import { EvidenceRecordPanel } from '@/components/intelligence/EvidenceRecordPanel';
import { DataUnavailable } from './DataUnavailable';
import { EvidenceBadge } from './EvidenceBadge';

/**
 * Research → Structure (Task 3C, 2026-12-22).
 *
 * Market structure here is NOT computed again. It is the evidence record
 * StartOva Intelligence keeps for the symbol (`GET /workstation/evidence/:symbol`),
 * read from the same structure engine over closed 5-minute candles, rendered
 * by the same component. So Research and Intelligence cannot disagree about a
 * zone, a break of structure, a sweep, a gap, VWAP, the 15-minute and 1-hour
 * trend, sector or volume, and the record carries its own freshness and what
 * would invalidate it.
 *
 * The record is part of StartOva Intelligence, so the server's access rule
 * decides who sees it (the same guard as the Intelligence screen); everyone
 * else is told so, with a link to the plans.
 */
/** The symbols the structure scan reads: NSE names as the Intelligence boards show them. */
const SCANNABLE = /^[A-Z0-9&_-]{1,30}$/;

export function StructurePanel({ symbol }: { symbol: string }) {
  const router = useRouter();
  const scannable = SCANNABLE.test(symbol);
  const access = useIntelligenceAccess(scannable);
  const [side, setSide] = useState<BoardSide | null>(null);

  return (
    <Card title="Market structure" subtitle="· the StartOva Intelligence evidence record for this symbol">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-faint">
        <EvidenceBadge kind="observation" />
        <span>
          Read by the structure engine from closed 5-minute candles: zones, breaks of structure, liquidity sweeps, gaps, VWAP, the 15-minute and
          1-hour trend, sector and volume. It describes how price is structured, not what to trade.
        </span>
      </div>

      {!scannable && (
        <DataUnavailable
          title="Market structure unavailable"
          reason={`The structure scan reads NSE symbols only; ${symbol} is not one of them.`}
        />
      )}

      {scannable && access.isLoading && (
        <div className="flex justify-center py-8">
          <CandleLoader size="sm" label="Checking access" />
        </div>
      )}

      {access.isError && <DataUnavailable title="Market structure unavailable" reason="Your access to StartOva Intelligence could not be checked right now." />}

      {access.data && !access.data.allowed && (
        <div className="rounded-lg border border-dashed border-border2 px-4 py-6 text-center" data-testid="research-structure-locked">
          <p className="text-sm font-semibold text-muted">Market structure is part of StartOva Intelligence</p>
          <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-faint">{access.data.text}</p>
          {access.data.reason === 'no_sentinel' && (
            <Link href="/intelligence/plans" className={buttonClasses({ variant: 'outline', size: 'sm', className: 'mt-3' })}>
              See StartOva Intelligence plans
            </Link>
          )}
        </div>
      )}

      {access.data?.allowed && (
        <div data-testid="research-structure">
          <EvidenceRecordPanel
            symbol={symbol}
            side={side}
            onSide={setSide}
            onSymbol={(next) => {
              setSide(null);
              router.push(`/research?symbol=${encodeURIComponent(next)}&section=structure`);
            }}
            chartHref={`/intelligence?symbol=${encodeURIComponent(symbol)}#intel-chart`}
            chartLabel="Open the 5m chart in Intelligence"
          />
        </div>
      )}
    </Card>
  );
}
