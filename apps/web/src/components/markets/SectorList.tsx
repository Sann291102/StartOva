'use client';

import { Change, LineIcon, mapFill } from '@startova/ui';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { fmt } from '@/lib/format';
import { known, type SectorMove } from '@/lib/markets/stocks';
import { sectorTone, stockTone, toneWords, type Moment } from '@/lib/markets/tone';

export const NOT_SORTED = 'Not classified';
const OTHER = 'Other';
export const BASIS = { value: 'weighed by market value', plain: 'plain average' } as const;

/** The stocks of each industry of a sector, the industries by name, the strongest stock first. */
export function byIndustry(stocks: readonly DhanLiveQuote[], industryOf: Readonly<Record<string, string>>): Array<[string, DhanLiveQuote[]]> {
  const groups = new Map<string, DhanLiveQuote[]>();
  for (const q of stocks) {
    const name = industryOf[q.symbol] ?? OTHER;
    groups.set(name, [...(groups.get(name) ?? []), q]);
  }
  return Array.from(groups, ([name, list]): [string, DhanLiveQuote[]] => [name, list.sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity) || a.symbol.localeCompare(b.symbol))])
    .sort(([a], [b]) => Number(a === OTHER) - Number(b === OTHER) || a.localeCompare(b));
}

/**
 * Every sector as a line that opens to all of its stocks. The tiles of the map
 * are as large as today's trading, so most are too small for a name; here each
 * stock can be read, on a phone too. The colours are those of the map.
 */
export function SectorList({ moves, stocks, sectorOf, industryOf, moment, open, onOpen, onStock }: {
  moves: readonly SectorMove[];
  stocks: readonly DhanLiveQuote[];
  sectorOf: Readonly<Record<string, string>>;
  industryOf: Readonly<Record<string, string>>;
  moment: Moment;
  /** The open sector, or null. */
  open: string | null;
  onOpen: (sector: string | null) => void;
  onStock: (symbol: string) => void;
}) {
  const rest = stocks.filter((q) => !sectorOf[q.symbol]);
  const rows: Array<Pick<SectorMove, 'sector' | 'stocks' | 'changePct' | 'basis' | 'up' | 'down'>> = [...moves, ...(rest.length ? [{ sector: NOT_SORTED, stocks: rest.length, changePct: null, basis: null, up: 0, down: 0 }] : [])];
  return (
    <ul aria-label="Sectors and their stocks" className="border-t border-border">
      {rows.map((r, i) => {
        const isOpen = open === r.sector;
        const tone = sectorTone(r.changePct, moment);
        const id = `sector-${i}`;
        return (
          <li key={r.sector} className="border-b border-border" data-sector={r.sector}>
            <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={() => onOpen(isOpen ? null : r.sector)}
              className="grid min-h-[44px] w-full grid-cols-[16px_10px_minmax(0,1fr)_84px_90px] items-center gap-2.5 px-1 text-left text-[13px] text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-[760px]:grid-cols-[16px_10px_minmax(0,1fr)_84px]">
              <LineIcon name="right" size={14} className={isOpen ? 'rotate-90' : undefined} />
              <span aria-hidden="true" className="h-5 rounded-[2px]" style={{ background: mapFill(tone.step, tone.why === 'stale') }} />
              <span className="min-w-0 truncate"><b className="font-semibold">{r.sector}</b> <span className="text-muted">{r.stocks} {r.stocks === 1 ? 'stock' : 'stocks'}</span></span>
              <Change value={r.changePct} quiet={tone.why !== 'live'} className="text-right" />
              <span className="text-right text-[12px] tabular-nums text-muted max-[760px]:hidden">{r.basis && `${r.up} up, ${r.down} down`}</span>
            </button>
            {isOpen && (
              <div id={id} className="pb-3 pl-7 pr-1 max-[760px]:pl-1">
                {r.basis && <p className="pb-1 text-[12px] text-muted">Change {BASIS[r.basis]}.{r.basis === 'plain' && ' The market value of a stock is missing.'}</p>}
                {byIndustry(stocks.filter((q) => (r.sector === NOT_SORTED ? !sectorOf[q.symbol] : sectorOf[q.symbol] === r.sector)), industryOf).map(([name, list]) => (
                  <section key={name} aria-label={name} className="pt-1.5">
                    <h3 className="pb-1 text-[12px] font-semibold text-muted">{name}, {list.length}</h3>
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-0.5">
                      {list.map((q) => <StockTile key={q.symbol} q={q} moment={moment} onStock={onStock} />)}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function StockTile({ q, moment, onStock }: { q: DhanLiveQuote; moment: Moment; onStock: (symbol: string) => void }) {
  const tone = stockTone(q, moment);
  const move = tone.why === 'none' ? 'no price' : `${q.changePct! > 0 ? '+' : q.changePct! < 0 ? '−' : ''}${Math.abs(q.changePct!).toFixed(2)}%`;
  const said = [`${q.symbol} ${move}`, q.displayName, known(q.ltp) && `₹${fmt(q.ltp)}`, toneWords(tone, moment)].filter(Boolean).join(', ');
  return (
    <button type="button" onClick={() => onStock(q.symbol)} aria-label={said} title={said} data-stock={q.symbol} data-tone={tone.why}
      className="flex min-h-[44px] flex-col justify-center px-2 text-left text-[12px] leading-tight text-fill-on hover:outline hover:outline-2 hover:-outline-offset-2 hover:outline-text focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-text"
      style={{ background: mapFill(tone.step, tone.why === 'stale') }}>
      <b className="w-full truncate">{q.symbol}</b>
      <span className="tabular-nums">{move}</span>
    </button>
  );
}
