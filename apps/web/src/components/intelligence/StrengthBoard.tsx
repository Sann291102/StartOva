'use client';

import { useEffect, useState } from 'react';
import { MARKET_POLL_MS, type IndexStructure, type MarketIntel, type StrengthIndex, type StrengthRow } from '@/lib/intelligence/api';
import {
  BOARD_STATES,
  EVIDENCE_CHIP,
  fmtVolume,
  rankChangeLabel,
  rankChanges,
  sessionLabel,
  structureChips,
  viewBoard,
  type BoardSide,
  type BoardSort,
} from '@/lib/intelligence/model';
import { Badge, INTEL, fmtPct, fmtPrice, fmtTimeIst } from './ui';

const SORTS: Array<{ key: BoardSort; label: string }> = [
  { key: 'rank', label: 'Rank' },
  { key: 'change', label: '%Chg' },
  { key: 'volume', label: 'Volume' },
  { key: 'state', label: 'State' },
];

/**
 * Bullish Strength / Bearish Strength (milestone 2).
 *
 * Each row is one NSE F&O stock from the server's snapshot, with the four
 * evidence checks it passed and a state that describes where price sits.
 * Nothing on a row is a level, a quantity or an instruction (ADR-002). Open a
 * row to see the prices it was computed from and how its rank was reached.
 */
export function StrengthBoard({
  side,
  intel,
  loading,
  failed,
  fetchedAt,
  todayIst,
  evidenceSymbol = null,
  onEvidence,
  showAll = false,
  onShowAll,
  onChartIndex,
}: {
  side: BoardSide;
  intel: MarketIntel | undefined;
  loading: boolean;
  failed: boolean;
  /** When the last good snapshot reached this browser (epoch ms, 0 = never). */
  fetchedAt: number;
  todayIst: string;
  /** Milestone 4: the symbol the evidence panel shows, marked on its row. */
  evidenceSymbol?: string | null;
  /** Milestone 4: opening a row shows its evidence record. */
  onEvidence?: (symbol: string, side: BoardSide) => void;
  /** Every candidate is listed (the screen asked the API for `rows=all`). */
  showAll?: boolean;
  /** Ask for every candidate (search typed, or "Show all"), or back to the top 25. */
  onShowAll?: (all: boolean) => void;
  /** Put a headline index on the chart workspace. */
  onChartIndex?: (symbol: string) => void;
}) {
  const bull = side === 'bull';
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<BoardSort>('rank');
  const [state, setState] = useState('all');
  const [open, setOpen] = useState<string | null>(null);

  const ok = intel?.status === 'ok' ? intel : null;
  const board = ok ? ok.boards[side] : null;
  // A search covers every candidate, not just the top 25 on screen.
  useEffect(() => {
    if (query.trim()) onShowAll?.(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const listedAll = board ? board.limit === null : false;
  const hidden = board ? Math.max(0, board.candidates - board.rows.length) : 0;
  const rows = board ? viewBoard(board.rows, side, { query, sort, state }) : [];

  // Rank change since the previous snapshot THIS browser saw. Kept in the
  // browser, not on the server, so replicas never disagree about it.
  const [ranks, setRanks] = useState<{ at: string | null; prev: Map<string, number> | null; cur: Map<string, number> | null }>({
    at: null,
    prev: null,
    cur: null,
  });
  const snapshotAt = ok?.snapshotAt ?? null;
  useEffect(() => {
    if (!snapshotAt || !board) return;
    const cur = new Map(board.rows.map((r) => [r.symbol, r.rank] as const));
    setRanks((r) => (r.at === snapshotAt ? r : { at: snapshotAt, prev: r.cur, cur }));
    // Only a new snapshot moves the comparison on; `board` changes with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshotAt]);
  const changes = board ? rankChanges(ranks.at === snapshotAt ? ranks.prev : ranks.cur, board.rows) : new Map<string, number | 'new'>();
  const nextRefresh = fetchedAt ? fetchedAt + MARKET_POLL_MS : 0;
  // A refetch failed but an earlier snapshot is still in hand: keep it on
  // screen, and say plainly that it is not current.
  const failedWithOld = failed && !!ok;
  const accent = bull ? 'text-[#7CF0B8]' : 'text-[#FF9AAB]';

  return (
    <section
      data-testid={`intel-board-${side}`}
      className={`flex h-full flex-col rounded-2xl border p-4 ${bull ? 'border-[#2FD68B]/25 bg-[#2FD68B]/[0.02]' : 'border-[#FF5470]/25 bg-[#FF5470]/[0.02]'}`}
    >
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className={`text-[14px] ${INTEL.heading} ${accent}`}>{bull ? '↗ Bullish Strength' : '↘ Bearish Strength'}</h2>
          {board && (
            <Badge tone={bull ? 'bull' : 'bear'} testId={`intel-board-${side}-count`}>
              {board.rows.length} / {board.candidates}
            </Badge>
          )}
        </div>
        {ok && (
          <span className={`text-[10px] text-slate-500 ${INTEL.mono}`}>
            {ok.universe.name} · upd {fmtTimeIst(ok.newestTickAt ?? ok.snapshotAt, false)}
            {nextRefresh > 0 && !failedWithOld ? ` · next ${fmtTimeIst(new Date(nextRefresh), false)}` : ''}
          </span>
        )}
      </header>

      {loading && !intel && <div className="h-64 animate-pulse rounded-xl bg-white/[0.03]" />}
      {((failed && !ok) || intel?.status === 'unavailable' || intel?.status === 'disabled') && <BoardBlocked intel={intel} failed={failed} />}
      {failedWithOld && (
        <p
          className="mb-2 rounded-lg border border-[#FF5470]/30 bg-[#FF5470]/[0.06] px-2.5 py-1.5 text-[11px] text-[#FFB3C0]"
          data-testid={`intel-board-${side}-unreachable`}
        >
          Ranking snapshot unreachable. Nothing below is current; the last good snapshot reached this screen at{' '}
          {fmtTimeIst(new Date(fetchedAt))} IST. Retrying every {MARKET_POLL_MS / 1000} s.
        </p>
      )}

      {ok && board && (
        <>
          {ok.stale && (
            <p className="mb-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.06] px-2.5 py-1.5 text-[11px] text-amber-200" data-testid={`intel-board-${side}-stale`}>
              Stale: no stock has ticked since {fmtTimeIst(ok.newestTickAt)} IST while the market is open. The board is frozen at that snapshot.
            </p>
          )}
          {!ok.sessionLive && !ok.stale && (
            <p className="mb-2 text-[11px] text-slate-500" data-testid={`intel-board-${side}-session`}>
              Market closed · {sessionLabel(ok.session, false, todayIst)}. The board refreshes when trading resumes.
            </p>
          )}

          <IndexStrip side={side} indices={ok.indices} structure={ok.indexStructure} onChart={onChartIndex} />

          <div className="mb-2 flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search symbol or name"
              aria-label={`Search the ${bull ? 'Bullish' : 'Bearish'} Strength board`}
              maxLength={40}
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#060A14] px-2.5 py-1.5 text-[12px] text-slate-200 placeholder:text-slate-600 focus:border-[#9A86FF]/50 focus:outline-none"
            />
            <div className="flex overflow-hidden rounded-lg border border-white/10" role="group" aria-label="Sort">
              {SORTS.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setSort(s.key)}
                  aria-pressed={sort === s.key}
                  className={`px-2 py-1.5 text-[11px] ${sort === s.key ? 'bg-white/10 text-slate-100' : 'text-slate-500 hover:text-slate-300'}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Filter by state">
            {[{ key: 'all', label: 'All' }, ...BOARD_STATES[side]].map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setState(s.key)}
                aria-pressed={state === s.key}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] ${state === s.key ? 'border-white/25 bg-white/10 text-slate-100' : 'border-white/10 text-slate-500 hover:text-slate-300'}`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <ol className="max-h-[640px] flex-1 space-y-1.5 overflow-y-auto pr-1" data-testid={`intel-board-${side}-rows`}>
            {rows.map((r) => (
              <BoardRow
                key={r.symbol}
                row={r}
                side={side}
                change={rankChangeLabel(changes.get(r.symbol))}
                nextRefresh={failedWithOld ? 0 : nextRefresh}
                open={open === r.symbol}
                inEvidence={evidenceSymbol === r.symbol}
                onToggle={() => {
                  if (open !== r.symbol) onEvidence?.(r.symbol, side);
                  setOpen(open === r.symbol ? null : r.symbol);
                }}
              />
            ))}
            {rows.length === 0 && (
              <li className="rounded-lg border border-dashed border-white/10 p-4 text-center text-[12px] text-slate-500">
                {board.candidates === 0
                  ? `No stock in the universe is ${bull ? 'above' : 'below'} its previous close in this snapshot.`
                  : 'No row matches this search or filter.'}
              </li>
            )}
          </ol>

          {(hidden > 0 || (listedAll && board.candidates > 25)) && (
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500">
              <span data-testid={`intel-board-${side}-listed`}>
                {listedAll ? `All ${board.candidates} listed` : `Top ${board.rows.length} of ${board.candidates}`}
              </span>
              <button
                type="button"
                data-testid={`intel-board-${side}-show-all`}
                onClick={() => onShowAll?.(!showAll)}
                className="rounded-lg border border-white/10 px-2.5 py-1 text-slate-300 hover:border-white/25 hover:text-slate-100"
              >
                {showAll ? 'Show top 25' : `Show all ${board.candidates}`}
              </button>
            </div>
          )}

          <p className="mt-2 text-[10px] leading-snug text-slate-500">
            Ordered by evidence met, then the mean of each row&apos;s percentiles inside today&apos;s universe (rules {ok.rulesVersion}). Second
            line: structure on closed 5-minute candles (VWAP, zone, break of structure, gap, sweep, retests)
            {ok.structure?.lastScanAt ? `, last scan ${fmtTimeIst(ok.structure.lastScanAt, false)} IST` : ok.structure?.enabled === false ? ', scan off on this server' : ''}.
            It does not change the order. RVOL is today&apos;s volume against the prior sessions&apos; average to the same time; sector is
            Dhan&apos;s classification. Evidence, not advice.
          </p>
        </>
      )}
    </section>
  );
}

function BoardBlocked({ intel, failed }: { intel: MarketIntel | undefined; failed: boolean }) {
  let text = 'The ranking is unavailable right now. Nothing is shown in its place.';
  if (intel?.status === 'disabled') {
    text =
      'Switched off on this server: market intelligence derived from exchange data stays off for customers until data-display rights are confirmed (gate G2). Set WORKSTATION_MARKET_DISPLAY=on only where that is allowed.';
  } else if (intel?.status === 'unavailable' && intel.reason === 'feed_unreachable') {
    text = 'The live-feed bridge is not answering, so there is no snapshot to rank. Nothing is shown in its place.';
  } else if (intel?.status === 'unavailable') {
    text = 'The feed answered, but no stock had a complete price, previous close and day range for one session. Nothing is ranked.';
  } else if (failed) {
    text = 'The market snapshot request failed. Nothing is shown in its place.';
  }
  return (
    <div data-testid="intel-board-blocked" className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] p-4 text-[12px] text-slate-400">
      {text}
    </div>
  );
}

function BoardRow({
  row,
  side,
  change,
  nextRefresh,
  open,
  onToggle,
  inEvidence = false,
}: {
  row: StrengthRow;
  side: BoardSide;
  /** This row is the one the evidence record panel shows. */
  inEvidence?: boolean;
  /** "▲2", "▼1", "new" or '' (see rankChangeLabel). */
  change: string;
  nextRefresh: number;
  open: boolean;
  onToggle: () => void;
}) {
  const bull = side === 'bull';
  const lit = bull ? 'border-[#2FD68B]/45 bg-[#2FD68B]/10 text-[#7CF0B8]' : 'border-[#FF5470]/45 bg-[#FF5470]/10 text-[#FF9AAB]';
  // Near the day's extreme takes the side's colour; a move that has crossed back
  // through today's open is caution (amber); holding is neutral.
  const nearExtreme = row.state.key === 'near-high' || row.state.key === 'near-low';
  const crossedBack = bull ? row.state.key === 'below-open' : row.state.key === 'above-open';
  const stateTone = nearExtreme ? (bull ? 'bull' : 'bear') : crossedBack ? 'amber' : 'muted';
  const ctx = row.structure?.status === 'ok' ? row.structure.context : undefined;
  return (
    <li
      className={`rounded-xl border bg-[#0A1022]/80 ${inEvidence ? 'border-[#9A86FF]/50' : open ? 'border-white/20' : 'border-white/[0.06]'}`}
      data-testid="intel-board-row"
      data-symbol={row.symbol}
      data-in-evidence={inEvidence}
    >
      <button type="button" onClick={onToggle} aria-expanded={open} className="w-full p-2.5 text-left">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <span className={`w-9 shrink-0 text-[11px] text-slate-500 ${INTEL.mono}`}>
              #{row.rank}
              {change && (
                <span
                  data-testid="intel-board-row-change"
                  title="Places moved since the previous snapshot this screen received"
                  className={`block text-[9px] ${change.startsWith('▲') ? 'text-[#7CF0B8]' : change.startsWith('▼') ? 'text-[#FF9AAB]' : 'text-[#9A86FF]'}`}
                >
                  {change}
                </span>
              )}
            </span>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-slate-100">{row.symbol}</div>
              <div className="truncate text-[11px] text-slate-500">
                {row.name}
                {ctx?.sector && (
                  <span className="text-slate-600" data-testid="intel-board-row-sector">
                    {' '}
                    · {ctx.sector}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-start gap-3 text-right">
            <div>
              <div className={`text-[12px] text-slate-200 ${INTEL.mono}`}>{fmtPrice(row.ltp)}</div>
              <div className={`text-[11px] ${INTEL.mono} ${row.changePct >= 0 ? 'text-[#7CF0B8]' : 'text-[#FF9AAB]'}`}>{fmtPct(row.changePct)}</div>
            </div>
            <div title={`${bull ? 'Relative strength' : 'Relative weakness'} percentile against NIFTY 50 inside today's universe`}>
              <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-500">{bull ? 'RS' : 'RW'}</div>
              <div className={`text-[11px] text-slate-300 ${INTEL.mono}`}>p{row.relativePercentile.toFixed(1)}</div>
            </div>
            {ctx?.rvol != null ? (
              <div
                title={`Volume so far today against the average of the prior ${ctx.rvolSessions ?? ''} sessions to the same time (shares today: ${fmtVolume(row.volume)})`}
                data-testid="intel-board-row-rvol"
              >
                <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-500">RVOL</div>
                <div className={`text-[11px] ${INTEL.mono} ${ctx.rvol >= 1 ? 'text-[#9EF2F9]' : 'text-slate-400'}`}>{ctx.rvol.toFixed(1)}×</div>
              </div>
            ) : (
              <div title="Shares traded today. Relative volume appears once the scan has read this stock's candles.">
                <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-500">Vol</div>
                <div className={`text-[11px] text-slate-300 ${INTEL.mono}`}>{fmtVolume(row.volume)}</div>
              </div>
            )}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 pl-9">
          <div className="flex flex-wrap gap-1">
            {row.evidence.map((e) => (
              <span
                key={e.key}
                title={`${e.label}: ${e.met === null ? 'cannot be checked' : e.met ? 'yes' : 'no'} (${e.value})`}
                data-met={String(e.met)}
                className={`rounded border px-1 py-px text-[9px] font-bold tracking-wide ${
                  e.met === true ? lit : e.met === null ? 'border-dashed border-white/15 text-slate-600' : 'border-white/10 text-slate-600'
                }`}
              >
                {EVIDENCE_CHIP[side][e.key]}
              </span>
            ))}
            <span className={`ml-1 text-[10px] text-slate-500 ${INTEL.mono}`}>
              {row.evidenceMet}/{row.evidenceTotal}
            </span>
          </div>
          <Badge tone={stateTone}>{row.state.label}</Badge>
        </div>
        <StructureLine row={row} side={side} lit={lit} />
      </button>
      {open && <RowWorking row={row} nextRefresh={nextRefresh} />}
    </li>
  );
}

/** Milestone 3: the six structure chips and the structure state, from the latest closed-candle scan. */
function StructureLine({ row, side, lit }: { row: StrengthRow; side: BoardSide; lit: string }) {
  const s = row.structure;
  const chips = structureChips(s);
  return (
    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 pl-9" data-testid="intel-board-row-structure" data-status={s?.status ?? 'absent'}>
      <div className="flex flex-wrap gap-1">
        {chips.map((c) => (
          <span
            key={c.key}
            title={c.title}
            data-met={String(c.met)}
            className={`rounded border px-1 py-px text-[9px] font-bold tracking-wide ${
              c.met === true ? lit : c.met === null ? 'border-dashed border-white/15 text-slate-600' : 'border-white/10 text-slate-600'
            }`}
          >
            {c.label}
          </span>
        ))}
      </div>
      {s?.status === 'ok' ? (
        <Badge tone={s.stale ? 'amber' : s.state.key === 'zone-broken' ? (side === 'bull' ? 'bear' : 'bull') : 'muted'}>
          {s.stale ? `${s.state.label} · stale` : s.state.label}
        </Badge>
      ) : (
        <span className="text-[10px] text-slate-600">{chips[0].title}</span>
      )}
    </div>
  );
}

/** How the row was ranked, from the inputs up. */
function RowWorking({ row, nextRefresh }: { row: StrengthRow; nextRefresh: number }) {
  const i = row.inputs;
  return (
    <div className="space-y-2 border-t border-white/[0.06] px-3 py-2.5 text-[11px]" data-testid="intel-board-row-working">
      <h4 className={INTEL.label}>Why ranked here</h4>
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
        <Cell label="Prev close" value={fmtPrice(i.previousClose)} />
        <Cell label="Open" value={fmtPrice(i.open)} />
        <Cell label="High" value={fmtPrice(i.high)} />
        <Cell label="Low" value={fmtPrice(i.low)} />
        <Cell label="Last" value={fmtPrice(i.ltp)} />
        <Cell label="Tick" value={fmtTimeIst(i.updatedAt)} />
      </div>
      <ul className="space-y-0.5">
        {row.evidence.map((e) => (
          <li key={e.key} className="flex justify-between gap-2">
            <span className={e.met ? 'text-slate-200' : 'text-slate-500'}>
              {e.met === true ? '✓' : e.met === null ? '?' : '✗'} {e.label}
            </span>
            <span className={`text-slate-400 ${INTEL.mono}`}>{e.value}</span>
          </li>
        ))}
      </ul>
      <p className="text-slate-500">
        Component percentiles: relative {row.components.relative.toFixed(1)} · from open {row.components.fromOpen.toFixed(1)} · day range{' '}
        {row.components.range === null ? 'n/a (flat range)' : row.components.range.toFixed(1)} → mean{' '}
        <span className={`text-slate-300 ${INTEL.mono}`}>{row.score.toFixed(1)}</span>. An ordering aid inside this snapshot, not a probability. Session{' '}
        {i.session}.
      </p>
      {row.structure?.status === 'ok' && (
        <div data-testid="intel-board-row-structure-working">
          <h4 className={INTEL.label}>Structure · closed 5-minute candles</h4>
          <ul className="mt-0.5 space-y-0.5 text-slate-400">
            {row.structure.working.map((w) => (
              <li key={w}>· {w}</li>
            ))}
          </ul>
          <p className={`mt-0.5 text-[10px] text-slate-500 ${INTEL.mono}`}>
            Last closed candle {fmtTimeIst(new Date(Date.parse(row.structure.lastClosedAt)), false)} IST · scanned {fmtTimeIst(row.structure.scannedAt)} IST
            {row.structure.stale ? ' · stale: the scan is behind the market' : ''}
          </p>
        </div>
      )}
      <p className={`text-[10px] text-slate-500 ${INTEL.mono}`} data-testid="intel-board-row-footer">
        Evidence {row.evidenceMet}/{row.evidenceTotal} · updated {fmtTimeIst(i.updatedAt)}
        {nextRefresh > 0 ? ` · next refresh ${fmtTimeIst(new Date(nextRefresh))}` : ''}
      </p>
    </div>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-white/[0.06] bg-white/[0.02] px-1.5 py-1">
      <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-500">{label}</div>
      <div className={`text-[11px] text-slate-200 ${INTEL.mono}`}>{value}</div>
    </div>
  );
}

/**
 * The headline indices on this board's side of the previous close (NIFTY 50,
 * SENSEX, BANKNIFTY, FINNIFTY, MIDCAP SELECT, BANKEX), with their structure
 * read for this side. Indices are context, not board rows: they carry no rank
 * and no evidence record, and opening one puts it on the chart.
 */
function IndexStrip({
  side,
  indices,
  structure,
  onChart,
}: {
  side: BoardSide;
  indices: StrengthIndex[];
  structure?: IndexStructure[];
  onChart?: (symbol: string) => void;
}) {
  const bull = side === 'bull';
  const mine = indices.filter((i) => i.changePct !== null && (bull ? i.changePct > 0 : i.changePct < 0));
  const flat = indices.filter((i) => i.changePct === 0);
  const shown = bull ? [...mine, ...flat] : mine;
  return (
    <div className="mb-2 rounded-xl border border-white/[0.06] bg-[#060A14]/60 p-2" data-testid={`intel-board-${side}-indices`}>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-500">Headline indices</span>
        <span className="text-[9px] text-slate-600">{shown.length} of {indices.length}</span>
      </div>
      {shown.length === 0 ? (
        <p className="text-[11px] text-slate-500" data-testid={`intel-board-${side}-indices-none`}>
          No headline index is {bull ? 'above' : 'below'} its previous close in this snapshot.
        </p>
      ) : (
        <ul className="space-y-1">
          {shown.map((i) => {
            const s = structure?.find((x) => x.symbol === i.symbol)?.[side];
            return (
              <li key={i.symbol}>
                <button
                  type="button"
                  onClick={() => onChart?.(i.symbol)}
                  data-testid="intel-board-index"
                  data-symbol={i.symbol}
                  title={`Put ${i.name} on the chart`}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-white/[0.04]"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-semibold text-slate-100">{i.name}</span>
                    <span className="block truncate text-[10px] text-slate-500">
                      {s?.status === 'ok' ? s.state.label : 'Structure not read yet'}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`block text-[11px] text-slate-200 ${INTEL.mono}`}>{i.ltp === null ? '—' : fmtPrice(i.ltp)}</span>
                    <span className={`block text-[10px] ${INTEL.mono} ${(i.changePct ?? 0) >= 0 ? 'text-[#7CF0B8]' : 'text-[#FF9AAB]'}`}>
                      {i.changePct === null ? '—' : fmtPct(i.changePct)}
                      {i.relativePct !== null && i.symbol !== 'NIFTY' ? ` · ${i.relativePct >= 0 ? '+' : ''}${i.relativePct.toFixed(2)} vs N50` : ''}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
