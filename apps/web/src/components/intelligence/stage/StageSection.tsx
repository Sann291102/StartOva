'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NO_FILTER, matchStocks, sectorMoves, setupCounts, type SectorMove, type StageFilter } from '@/lib/intelligence/stage/filter';
import { rank, type StageSide } from '@/lib/intelligence/stage/model';
import { missingHistory } from '@/lib/intelligence/stage/response';
import { useStage } from '@/lib/intelligence/stage/useStage';
import { fmtPct } from '../ui';
import { MarketStage, type MarketStageHandle, type StageWindows } from './MarketStage';
import { StageList } from './StageList';
import { Notice, STAGE } from './light';

/** Below this the picture is too narrow to read, so only the list is offered. */
const STAGE_MIN_WIDTH = 900;
const MIN_HEIGHT = 520;
const SIDES: { value: StageSide | null; label: string }[] = [
  { value: null, label: 'All' },
  { value: 'bull', label: 'Bullish' },
  { value: 'bear', label: 'Bearish' },
];

/**
 * The first screen of /intelligence: the market stage with its filters, sized
 * to the space under the app's own header. Opening a stock hands it to the
 * panels below.
 */
export function StageSection({ onOpen, bar, notices }: { onOpen: (symbol: string, side: StageSide) => void; bar: (sectors: ReactNode) => ReactNode; notices: ReactNode }) {
  const host = useRef<HTMLElement>(null);
  const stage = useRef<MarketStageHandle>(null);
  const [cards, setCards] = useState<string[]>([]);
  const { response, error, loading, stocks, ticked } = useStage(true, cards);
  const [filter, setFilter] = useState<StageFilter>(NO_FILTER);
  const [view, setView] = useState<'stage' | 'list' | null>(null);
  const [windows, setWindows] = useState<StageWindows | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [full, setFull] = useState(false);

  // The app frame scrolls inside <main>; the stage fills exactly what that shows.
  useEffect(() => {
    const frame = host.current?.closest('main');
    if (!frame) return;
    const read = () => setSize((s) => (s && s.w === frame.clientWidth && s.h === frame.clientHeight ? s : { w: frame.clientWidth, h: frame.clientHeight }));
    read();
    const o = new ResizeObserver(read);
    o.observe(frame);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement !== null && document.fullscreenElement === host.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  const ok = response?.status === 'ok' ? response : null;
  const narrow = size !== null && size.w < STAGE_MIN_WIDTH;
  const showing = narrow ? 'list' : (view ?? 'stage');
  const hasPaths = stocks.some((s) => s.path);
  const filterKey = JSON.stringify(filter);

  // The same Set while its members are the same, so a price tick does not re-filter the picture.
  const kept = useRef<Set<string> | null>(null);
  const matches = useMemo(() => {
    const next = matchStocks(stocks, filter);
    const old = kept.current;
    if (next && old && next.size === old.size && Array.from(next).every((x) => old.has(x))) return old;
    kept.current = next;
    return next;
  }, [stocks, filter]);
  const sectors = useMemo(() => sectorMoves(stocks), [stocks]);
  const setups = useMemo(() => setupCounts(stocks), [stocks]);

  // Draw the session once, when its paths first arrive.
  const played = useRef(false);
  useEffect(() => {
    if (!hasPaths || played.current || showing !== 'stage') return;
    // Next task, so a stage that is remounted straight away replays on the one that stays.
    const t = setTimeout(() => {
      played.current = true;
      stage.current?.replay();
    });
    return () => clearTimeout(t);
  }, [hasPaths, showing]);

  const open = (symbol: string) => {
    const s = stocks.find((x) => x.symbol === symbol);
    if (!s) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    onOpen(symbol, s.pct < 0 ? 'bear' : 'bull');
  };
  const openFirst = () => {
    if (!matches?.size) return;
    const r = rank(stocks.filter((s) => matches.has(s.symbol)));
    const exact = stocks.find((s) => s.symbol === filter.query.trim().toUpperCase());
    const first = exact ?? r.bull[0] ?? r.bear[0] ?? r.flat[0];
    if (first) open(first.symbol);
  };
  const set = (part: Partial<StageFilter>) => setFilter((f) => ({ ...f, ...part }));
  const missing = missingHistory(response);

  return (
    <section
      ref={host}
      data-testid="intel-stage"
      data-view={showing}
      aria-label="Market stage"
      className={`flex flex-col ${STAGE.page}`}
      style={{ height: full ? '100%' : size ? Math.max(MIN_HEIGHT, size.h) : 'calc(100dvh - 112px)', minHeight: MIN_HEIGHT }}
    >
      {bar(<SectorPicks sectors={sectors} chosen={filter.sector} onChoose={(sector) => set({ sector })} />)}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2" role="group" aria-label="Stage filters">
        {!narrow && <Choice label="View" value={showing} options={[{ value: 'stage', label: 'Stage' }, { value: 'list', label: 'List' }]} onChange={setView} />}
        <input
          type="search"
          value={filter.query}
          onChange={(e) => set({ query: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') openFirst();
            if (e.key === 'Escape') set({ query: '' });
          }}
          placeholder={stocks.length ? `Search ${stocks.length} stocks` : 'Search stocks'}
          aria-label="Search stocks. Enter opens the first match."
          data-testid="stage-search"
          className={`${STAGE.control} w-40`}
        />
        <Choice label="Side" value={filter.side} options={SIDES} onChange={(side) => set({ side })} />
        <select aria-label="Sector" data-testid="stage-sector" value={filter.sector ?? ''} onChange={(e) => set({ sector: e.target.value || null })} className={`${STAGE.control} max-w-[150px]`}>
          <option value="">All sectors</option>
          {sectors.map((s) => (
            <option key={s.sector} value={s.sector}>
              {s.sector} ({s.count})
            </option>
          ))}
        </select>
        <select aria-label="Setup" data-testid="stage-setup" value={filter.setup ?? ''} onChange={(e) => set({ setup: e.target.value || null })} className={`${STAGE.control} max-w-[130px]`}>
          <option value="">Any setup</option>
          {setups.map((s) => (
            <option key={s.setup} value={s.setup}>
              {s.setup} ({s.count})
            </option>
          ))}
          {filter.setup && !setups.some((s) => s.setup === filter.setup) && <option value={filter.setup}>{filter.setup} (0)</option>}
        </select>
        {matches && (
          <>
            <span data-testid="stage-match-count" aria-live="polite" className={`text-[13px] ${STAGE.muted}`}>
              {matches.size} of {stocks.length}
            </span>
            <button type="button" data-testid="stage-clear" className={STAGE.control} onClick={() => setFilter(NO_FILTER)}>
              Clear
            </button>
          </>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {showing === 'stage' && windows && <Pager side="bull" label="Bullish" windows={windows} onPage={(d) => stage.current?.page('bull', d)} />}
          {showing === 'stage' && windows && <Pager side="bear" label="Bearish" windows={windows} onPage={(d) => stage.current?.page('bear', d)} />}
          {showing === 'stage' && (
            <button type="button" className={STAGE.control} disabled={!hasPaths} onClick={() => stage.current?.replay()}>
              Replay
            </button>
          )}
          <button
            type="button"
            className={STAGE.control}
            onClick={() => void (full ? document.exitFullscreen() : host.current?.requestFullscreen?.().catch(() => undefined))}
          >
            {full ? 'Exit full screen' : 'Full screen'}
          </button>
        </div>
      </div>
      {notices}
      {ok && error && <Notice testId="stage-refresh-failed">The last refresh failed, so ranks and paths may be a few minutes old. Trying again.</Notice>}
      {missing && <Notice testId="stage-problem">{missing}</Notice>}
      <div className="relative min-h-0 flex-1">
        {ok ? (
          showing === 'stage' ? (
            <>
              <MarketStage ref={stage} stocks={stocks} ticked={ticked} matches={matches} filterKey={filterKey} onOpen={open} onCards={setCards} onWindows={setWindows} />
              {matches && !stocks.some((s) => matches.has(s.symbol) && s.pct !== 0) && (
                <p className="absolute left-[44%] right-4 top-6 text-sm">
                  {matches.size ? 'The matching stocks are unchanged today, so they have no rank on either side. The list shows them.' : 'No stock matches. Clear a filter to see more.'}
                </p>
              )}
            </>
          ) : (
            <StageList stocks={stocks} matches={matches} onOpen={open} />
          )
        ) : (
          <p data-testid="stage-blocked" className={`p-6 text-sm ${STAGE.muted}`}>
            {loading
              ? 'Reading the market…'
              : response?.status === 'disabled'
                ? 'Switched off on this server until data-display rights are confirmed (gate G2).'
                : response?.status === 'unavailable' && response.reason === 'feed_unreachable'
                  ? 'The live market feed is not answering, so there is nothing to rank. This screen keeps trying.'
                  : 'The market stage is unavailable right now. Nothing is shown in its place.'}
          </p>
        )}
      </div>
    </section>
  );
}

function Choice<T extends string | null>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex overflow-hidden rounded border border-[#b9c4bf]">
      {options.map((o) => (
        <button
          key={o.label}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`h-[30px] px-2.5 text-[13px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#3a3fc4] ${o.value === value ? 'bg-[#101715] text-white' : 'bg-white hover:bg-[#f0f4f2]'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Which ranks a side shows, with buttons for people who do not scroll. */
function Pager({ side, label, windows, onPage }: { side: StageSide; label: string; windows: StageWindows; onPage: (direction: 1 | -1) => void }) {
  const w = windows[side];
  if (!w.of) return null;
  const button = `${STAGE.control} w-7 !px-0`;
  return (
    <span className="flex items-center gap-1 text-[13px]" data-testid={`stage-pager-${side}`}>
      <span className={`font-semibold tabular-nums ${side === 'bull' ? STAGE.up : STAGE.down}`}>
        <span aria-hidden className="min-[1700px]:hidden">{side === 'bull' ? '▲ ' : '▼ '}</span>
        <span className="sr-only min-[1700px]:not-sr-only">{label} </span>
        {w.from}–{w.to} of {w.of}
      </span>
      <button type="button" className={button} disabled={w.from <= 1} aria-label={`${label}: stronger ranks`} onClick={() => onPage(-1)}>
        ‹
      </button>
      <button type="button" className={button} disabled={w.to >= w.of} aria-label={`${label}: weaker ranks`} onClick={() => onPage(1)}>
        ›
      </button>
    </span>
  );
}

const PICKS = 2;
/** The second pick on each end needs a wide window. */
const WIDE_ONLY = 'hidden min-[1900px]:inline';

/** The two strongest and two weakest sectors by the median move of their F&O stocks. Choosing one isolates its stocks. */
function SectorPicks({ sectors, chosen, onChoose }: { sectors: SectorMove[]; chosen: string | null; onChoose: (sector: string | null) => void }) {
  if (sectors.length < PICKS * 2) return null;
  const list = (items: SectorMove[]) =>
    items.map((s, i) => (
      <button
        key={s.sector}
        type="button"
        aria-pressed={chosen === s.sector}
        title={`${s.sector}: median move of its ${s.count} F&O stocks`}
        onClick={() => onChoose(chosen === s.sector ? null : s.sector)}
        className={`${i ? WIDE_ONLY : ''} whitespace-nowrap rounded px-1 hover:underline ${chosen === s.sector ? 'bg-[#101715] text-white' : ''}`}
      >
        <span className="inline-block max-w-[88px] truncate align-bottom min-[1900px]:max-w-none">{s.sector}</span>{' '}
        <span className={`font-semibold tabular-nums ${chosen === s.sector ? '' : s.median >= 0 ? STAGE.up : STAGE.down}`}>{fmtPct(s.median)}</span>
      </button>
    ));
  return (
    <div className="hidden items-center gap-1 text-[12.5px] min-[1360px]:flex" data-testid="stage-sectors">
      <span className={STAGE.muted}>Strongest sectors</span>
      {list(sectors.slice(0, PICKS))}
      <span className={`ml-2 ${STAGE.muted}`}>Weakest</span>
      {list(sectors.slice(-PICKS).reverse())}
    </div>
  );
}
