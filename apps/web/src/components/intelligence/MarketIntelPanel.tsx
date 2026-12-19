'use client';

import type { MarketIntel, StrengthIndex } from '@/lib/intelligence/api';
import { PICKS_PER_BOARD, exclusionText, picksPerBand, sectorCaption, sessionLabel } from '@/lib/intelligence/model';
import { Badge, INTEL, Panel, fmtPct, fmtTimeIst } from './ui';

/**
 * Market intelligence (milestone 2): breadth across the NSE F&O universe, the
 * sector heatmap, index strength, and leading / lagging sectors. Everything
 * comes from the same server snapshot as the two strength boards.
 *
 * The sector heatmap uses the NSE sectoral indices the feed carries. The
 * design's "constituents agreeing" count needs a stock-to-sector source that
 * does not exist yet, so it is named as missing rather than estimated.
 */
export function MarketIntelPanel({
  intel,
  loading,
  failed,
  todayIst,
}: {
  intel: MarketIntel | undefined;
  loading: boolean;
  failed: boolean;
  todayIst: string;
}) {
  const ok = intel?.status === 'ok' ? intel : null;

  return (
    <Panel
      title="Market intelligence"
      testId="intel-market-intel"
      aside={
        ok ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className={`text-[10px] text-slate-500 ${INTEL.mono}`}>
              {ok.universe.name} · {ok.universe.ranked} ranked · snapshot {fmtTimeIst(ok.snapshotAt)}
            </span>
            <Badge tone={ok.breadth.label === 'Broad advance' ? 'bull' : ok.breadth.label === 'Broad decline' ? 'bear' : 'muted'} testId="intel-breadth-label">
              {ok.breadth.label}
            </Badge>
          </div>
        ) : undefined
      }
    >
      {loading && !intel && <div className="h-48 animate-pulse rounded-xl bg-white/[0.03]" />}
      {!ok && !loading && (
        <div data-testid="intel-market-blocked" className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] p-4 text-[12px] text-slate-400">
          {intel?.status === 'disabled'
            ? 'Switched off on this server until data-display rights are confirmed (gate G2).'
            : 'Market intelligence is unavailable right now. Nothing is shown in its place.'}
          {failed ? ' The request failed.' : ''}
        </div>
      )}

      {ok && (
        <div className="space-y-4">
          <p className="text-[11px] text-slate-500" data-testid="intel-market-session">
            {sessionLabel(ok.session, ok.sessionLive, todayIst)}
            {ok.stale ? ' · stale: the feed stopped ticking' : ''} · newest tick {fmtTimeIst(ok.newestTickAt)} IST
          </p>

          <Breadth intel={ok} />

          <div>
            <h3 className={`mb-2 ${INTEL.label}`}>Sector heatmap · NSE sectoral indices · move vs previous close</h3>
            {ok.sectors.length === 0 ? (
              <p className="text-[12px] text-slate-500">The feed sent no sector indices in this snapshot.</p>
            ) : (
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5" data-testid="intel-sector-heatmap">
                {ok.sectors.map((s) => (
                  <SectorTile key={s.symbol} s={s} />
                ))}
              </div>
            )}
            <p className="mt-1.5 text-[10px] text-slate-600">
              Constituents agreeing per sector, and sector filters on the boards, need a stock-to-sector source (not available yet).
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h3 className={`mb-2 ${INTEL.label}`}>Index strength</h3>
              <IndexStrength indices={ok.indices} />
            </div>
            <div data-testid="intel-leaders">
              <h3 className={`mb-2 ${INTEL.label}`}>Leaders · laggards (sectors)</h3>
              <LeadLag sectors={ok.sectors} />
            </div>
          </div>

          <details className="text-[11px] text-slate-500">
            <summary className="cursor-pointer select-none text-slate-400">What this snapshot cannot show yet</summary>
            <ul className="mt-1.5 space-y-1">
              {ok.unavailable.map((u) => (
                <li key={u.what}>
                  <span className="text-slate-300">{u.what}</span>: needs {u.needs}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </Panel>
  );
}

function Breadth({ intel }: { intel: Extract<MarketIntel, { status: 'ok' }> }) {
  const b = intel.breadth;
  const total = b.advancing + b.declining + b.unchanged;
  const pct = (n: number) => (total === 0 ? 0 : (n / total) * 100);
  const peak = Math.max(1, ...b.distribution.map((d) => d.count));
  const picks = picksPerBand(b.distribution, [intel.boards.bull.rows, intel.boards.bear.rows]);
  const excluded = exclusionText(intel.universe.excluded);
  return (
    <div data-testid="intel-breadth">
      <div className="mb-1 flex items-center justify-between text-[12px]">
        <span className="text-[#7CF0B8]" data-testid="intel-breadth-adv">
          ▲ {b.advancing} advancing
        </span>
        <span className="text-slate-500">{b.unchanged} flat</span>
        <span className="text-[#FF9AAB]" data-testid="intel-breadth-dec">
          {b.declining} declining ▼
        </span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-white/[0.04]" aria-hidden>
        <div className="bg-[#2FD68B]" style={{ width: `${pct(b.advancing)}%` }} />
        <div className="bg-slate-500" style={{ width: `${pct(b.unchanged)}%` }} />
        <div className="bg-[#FF5470]" style={{ width: `${pct(b.declining)}%` }} />
      </div>

      <div className="mt-3 flex h-16 items-end gap-[3px]" role="img" aria-label="Names per 0.5 % band of the day's change, from −5 % to +5 %">
        {b.distribution.map((d, i) => (
          <div key={d.from} className="relative flex h-full flex-1 flex-col justify-end">
            {picks[i] > 0 && (
              <span
                data-testid="intel-breadth-pick"
                className="absolute inset-x-0 -top-0.5 text-center text-[9px] leading-none text-slate-200"
                title={`${picks[i]} of today's picks in this band`}
              >
                ○
              </span>
            )}
            <div
              title={`${d.from}% to ${d.to}%: ${d.count} names${picks[i] ? `, ${picks[i]} of today's picks` : ''}`}
              className={`rounded-t-sm ${d.to <= 0 ? 'bg-[#FF5470]/60' : 'bg-[#2FD68B]/60'}`}
              style={{ height: `${Math.max(d.count ? 6 : 1, (d.count / peak) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div className={`mt-0.5 flex justify-between text-[9px] text-slate-600 ${INTEL.mono}`}>
        <span>≤ −5%</span>
        <span>0</span>
        <span>≥ +5%</span>
      </div>
      <p className="mt-0.5 text-right text-[9px] text-slate-500">○ = today&apos;s picks: the top {PICKS_PER_BOARD} of each board</p>

      <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        <Mini label="A / D ratio" value={b.adRatio === null ? '—' : b.adRatio.toFixed(2)} />
        <Mini label="Median move" value={fmtPct(b.medianChangePct)} />
        <Mini label="Above / below open" value={`${b.aboveOpen} / ${b.belowOpen}`} />
        <Mini label="Near high / low" value={`${b.nearHigh} / ${b.nearLow}`} />
      </div>
      {excluded && <p className="mt-1.5 text-[10px] text-slate-600">Left out of the ranking: {excluded}.</p>}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 py-1.5">
      <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-500">{label}</div>
      <div className={`text-[12px] text-slate-200 ${INTEL.mono}`}>{value}</div>
    </div>
  );
}

function SectorTile({ s }: { s: StrengthIndex }) {
  const c = s.changePct;
  // Intensity follows the size of the move, capped at 3 %.
  const a = c === null ? 0 : Math.min(1, Math.abs(c) / 3);
  const bg = c === null ? 'rgba(255,255,255,0.02)' : c >= 0 ? `rgba(47,214,139,${0.08 + a * 0.32})` : `rgba(255,84,112,${0.08 + a * 0.32})`;
  return (
    <div
      className="rounded-lg border border-white/[0.06] px-2 py-1.5"
      style={{ background: bg }}
      title={`${s.name}: ${fmtPct(c)} · ${s.relativePct === null ? 'no NIFTY 50 comparison' : `${fmtPct(s.relativePct)} vs NIFTY 50`}`}
      data-testid="intel-sector-tile"
    >
      <div className="truncate text-[11px] font-semibold text-slate-100">{sectorCaption(s.name)}</div>
      <div className={`text-[12px] ${INTEL.mono} ${c === null ? 'text-slate-500' : c >= 0 ? 'text-[#7CF0B8]' : 'text-[#FF9AAB]'}`}>{fmtPct(c)}</div>
    </div>
  );
}

function IndexStrength({ indices }: { indices: StrengthIndex[] }) {
  if (indices.length === 0) return <p className="text-[12px] text-slate-500">No index quotes in this snapshot.</p>;
  const peak = Math.max(0.01, ...indices.map((i) => Math.abs(i.changePct ?? 0)));
  return (
    <ul className="space-y-1.5" data-testid="intel-index-strength">
      {indices.map((i) => {
        const c = i.changePct;
        return (
          <li key={i.symbol} className="grid grid-cols-[88px_1fr_60px] items-center gap-2 text-[11px]">
            <span className="truncate text-slate-300">{i.symbol}</span>
            <span className="h-1.5 overflow-hidden rounded-full bg-white/[0.04]">
              <span
                className={`block h-full rounded-full ${c !== null && c < 0 ? 'bg-[#FF5470]' : 'bg-[#2FD68B]'}`}
                style={{ width: `${c === null ? 0 : (Math.abs(c) / peak) * 100}%` }}
              />
            </span>
            <span className={`text-right ${INTEL.mono} ${c === null ? 'text-slate-500' : c >= 0 ? 'text-[#7CF0B8]' : 'text-[#FF9AAB]'}`}>{fmtPct(c)}</span>
          </li>
        );
      })}
    </ul>
  );
}

function LeadLag({ sectors }: { sectors: StrengthIndex[] }) {
  const priced = sectors.filter((s) => s.changePct !== null);
  if (priced.length === 0) return <p className="text-[12px] text-slate-500">No sector moves in this snapshot.</p>;
  const lead = priced.slice(0, 3);
  const lag = [...priced].reverse().slice(0, 3);
  const line = (list: StrengthIndex[]) => list.map((s) => `${sectorCaption(s.name)} ${fmtPct(s.changePct)}`).join(' · ');
  return (
    <div className="space-y-1.5 text-[12px]">
      <p>
        <span className="text-[#7CF0B8]">Leading</span> <span className="text-slate-300">{line(lead)}</span>
      </p>
      <p>
        <span className="text-[#FF9AAB]">Lagging</span> <span className="text-slate-300">{line(lag)}</span>
      </p>
      <p className="text-[10px] text-slate-600">Sector index moves against their previous close, in this snapshot.</p>
    </div>
  );
}
