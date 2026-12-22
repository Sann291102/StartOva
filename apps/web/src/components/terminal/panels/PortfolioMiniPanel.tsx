'use client';

import Link from 'next/link';
import { Panel, cn } from '@startova/ui';
import { inr, sign } from '@/lib/format';
import { usePortfolioSummary, useSignedIn } from '@/lib/query/usePortfolio';
import type { DockPanelContentProps } from './types';

/** Up/down colour for a P&L figure; flat is muted. */
function pnlClass(n: number): string {
  return n > 0 ? 'text-up' : n < 0 ? 'text-down' : 'text-text';
}

/**
 * Portfolio mini panel — a compact summary of the user's paper account for the
 * dock, linking to the full `/portfolio` workspace for the deep-dive tabs.
 *
 * Reads the same `/sim/portfolio` summary the Portfolio page polls. It used to
 * show a fixed set of invented figures to everyone, signed in or not (audit P0,
 * 2026-12-22). Signed out, it asks the visitor to sign in; if the summary
 * cannot be loaded it says so rather than showing numbers.
 */
export function PortfolioMiniPanel({ className, actions, collapsed }: DockPanelContentProps) {
  const signedIn = useSignedIn();
  const summary = usePortfolioSummary(signedIn);
  const P = summary.data;

  return (
    <Panel title="Portfolio" className={className} actions={actions} collapsed={collapsed} scroll={false}>
      {!signedIn ? (
        <p className="text-xs text-muted">Sign in to see your paper portfolio.</p>
      ) : summary.isLoading ? (
        <p className="text-xs text-faint">Loading…</p>
      ) : !P ? (
        <p className="text-xs text-muted">Your portfolio could not be loaded.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 text-xs" data-testid="portfolio-mini-summary">
          <div>
            <div className="text-faint">Current value</div>
            <div className="font-mono text-sm font-bold tabular-nums text-text">{inr(P.currentValue)}</div>
          </div>
          <div>
            <div className="text-faint">Today&apos;s P&amp;L</div>
            <div className={cn('font-mono text-sm font-bold tabular-nums', pnlClass(P.dailyPnl))}>
              {sign(P.dailyPnl)}
              {inr(P.dailyPnl)}
            </div>
          </div>
          <div>
            <div className="text-faint">Overall P&amp;L</div>
            <div className={cn('font-mono text-sm tabular-nums', pnlClass(P.overallPnl))}>
              {sign(P.overallPnl)}
              {inr(P.overallPnl)}
            </div>
          </div>
          <div>
            <div className="text-faint">Open positions</div>
            <div className="font-mono text-sm tabular-nums text-text">{P.openPositionsCount}</div>
          </div>
        </div>
      )}
      <Link href="/portfolio" className="mt-3 inline-block text-[11px] font-semibold text-accent hover:underline">
        Open full Portfolio workspace →
      </Link>
    </Panel>
  );
}
