'use client';

import Link from 'next/link';
import { Section, cn } from '@startova/ui';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { rankSectors } from '@/lib/markets/homeSummary';
import { directionClass, directionOf } from '@/lib/markets/quoteDisplay';
import { pctOrDash } from '@/lib/format';

/**
 * SectorHeatmap: sectors ranked best to worst, each with a bar that grows
 * left (down) or right (up) from a zero line. Green and red are the market
 * colours, used for direction only.
 *
 * The ranking prefers the NSE sectoral indices the bridge publishes (the
 * exchange's own sector measure). An older bridge without them falls back to
 * the average move of a few tracked stocks per sector, and the caption says
 * which one the page is showing. A sector with no known move, or every
 * sector when the feed is unreachable, keeps its name and shows "—" with no
 * bar: never an invented move (audit P0, 2026-12-22).
 */
export function SectorHeatmap() {
  const { sectors, stocks, status } = useDhanLiveFeed();
  const live = status === 'live' || status === 'closed';
  const ranking = rankSectors(live ? sectors : null, live ? stocks : null);
  const maxAbs = Math.max(0.01, ...ranking.rows.map((r) => (r.changePct === null ? 0 : Math.abs(r.changePct))));

  return (
    <Section
      title="Sectors, best to worst"
      divider={false}
      meta={ranking.basis === 'index' ? 'NSE sector indices, change today' : 'Average change of tracked stocks'}
      actions={
        <Link href="/markets" className="text-xs font-semibold text-accent hover:underline">
          Open Markets
        </Link>
      }
    >
      <ul className="space-y-0.5">
        {ranking.rows.map((s) => {
          const known = s.changePct !== null;
          const width = known ? (Math.abs(s.changePct!) / maxAbs) * 50 : 0;
          const up = known && s.changePct! >= 0;
          return (
            <li key={s.key}>
              <Link
                href={s.href}
                className="-mx-2 grid grid-cols-[7.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 rounded px-2 py-1 transition-colors duration-micro hover:bg-hover"
              >
                <span className="truncate text-sm text-text">{s.name}</span>
                <span aria-hidden="true" className="relative h-3">
                  <span className="absolute inset-y-[-3px] left-1/2 w-px bg-border" />
                  {known && width > 0 && (
                    <span
                      className={cn('absolute inset-y-0', up ? 'left-1/2 rounded-r bg-up' : 'right-1/2 rounded-l bg-down')}
                      style={{ width: `${width}%` }}
                    />
                  )}
                </span>
                <span className={cn('text-right font-mono text-xs tabular-nums', directionClass(directionOf(s.changePct)))}>
                  {pctOrDash(s.changePct)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
