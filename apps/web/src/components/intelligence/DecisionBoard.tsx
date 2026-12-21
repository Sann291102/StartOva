'use client';

import { useMemo, useState } from 'react';
import { useDecisions, type DecisionRow, type DecisionStage } from '@/lib/intelligence/api';
import { agentCode, type BoardSide } from '@/lib/intelligence/model';
import { Badge, INTEL, Panel, Unavailable, fmtTimeIst } from './ui';

type Filter = 'all' | 'holding' | 'held_back';

const STAGE_TONE: Record<DecisionStage, 'cyan' | 'bull' | 'amber'> = { decision: 'cyan', risk: 'bull', setup: 'amber' };
const STAGE_N: Record<DecisionStage, string> = { setup: '06', risk: '07', decision: '08' };
/** Rows drawn before "Show all"; the list itself is never cut on the server. */
const FIRST_ROWS = 40;

/**
 * Every open setup from the last finished Intelligence pass: how far it got
 * through the four gating checks (stage 06, 07 or 08), which checks hold it
 * back, and how the pipeline agents voted. The counts are the pass's own
 * stage counts, from the same list. Evidence only: it names no price, level,
 * size or action, and opening a row only shows its record.
 */
export function DecisionBoard({ onOpen }: { onOpen: (symbol: string, side: BoardSide) => void }) {
  const q = useDecisions();
  const [filter, setFilter] = useState<Filter>('all');
  const [showAll, setShowAll] = useState(false);
  const data = q.data;
  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    if (filter === 'holding') return all.filter((r) => r.stage !== 'setup');
    if (filter === 'held_back') return all.filter((r) => r.stage === 'setup');
    return all;
  }, [data, filter]);

  const title = (
    <span>
      Decisions{' '}
      <span className="ml-1 font-normal normal-case tracking-normal text-slate-500">
        Every open setup from the last finished pass, and what holds each one back. Not advice.
      </span>
    </span>
  );

  if (q.isError && !data) {
    return (
      <Panel title={title} testId="intel-decisions">
        <Unavailable what="The decision list" />
      </Panel>
    );
  }
  if (!data) {
    return (
      <Panel title={title} testId="intel-decisions">
        <div className="h-24 animate-pulse rounded-xl bg-white/[0.04]" />
      </Panel>
    );
  }
  if (data.status !== 'ok' || !data.counts) {
    const why =
      data.status === 'no_pass'
        ? 'No Intelligence pass has finished yet.'
        : data.status === 'not_recorded'
          ? `The last finished pass (${fmtTimeIst(data.pass?.finishedAt)} IST) ran before decisions were recorded. The next pass records them.`
          : 'The pass record is unavailable right now. Nothing is shown in its place.';
    return (
      <Panel title={title} testId="intel-decisions">
        <p className="text-[12.5px] text-slate-400" data-testid="intel-decisions-status" data-status={data.status}>
          {why}
        </p>
      </Panel>
    );
  }

  const c = data.counts;
  const shown = showAll ? rows : rows.slice(0, FIRST_ROWS);
  return (
    <Panel
      title={title}
      testId="intel-decisions"
      aside={
        <span className={`text-[11px] text-slate-500 ${INTEL.mono}`} data-testid="intel-decisions-pass" data-run={data.pass?.runId}>
          pass on the {fmtTimeIst(data.pass?.candleAt, false)} IST candle · finished {fmtTimeIst(data.pass?.finishedAt)} IST
        </span>
      }
    >
      <div className="mb-3 grid gap-2 sm:grid-cols-3">
        <Count testId="intel-decisions-count-setups" n={c.setups} label="06 · open setups" />
        <Count testId="intel-decisions-count-risk" n={c.risk} label="07 · every gating check holds" />
        <Count testId="intel-decisions-count-ready" n={c.ready} label="08 · retesting with every gating check holding" />
      </div>
      {c.heldBackBy.length > 0 && (
        <p className="mb-3 text-[11.5px] text-slate-400" data-testid="intel-decisions-held-back">
          Held back by:{' '}
          {c.heldBackBy.map((h, i) => (
            <span key={h.key}>
              {i > 0 && ' · '}
              {h.label} <span className={INTEL.mono}>{h.count}</span>
            </span>
          ))}
          . A setup can be held back by more than one check.
        </p>
      )}
      <div className="mb-2 flex flex-wrap gap-1" role="group" aria-label="Filter decisions">
        {(
          [
            ['all', `All ${c.setups}`],
            ['holding', `Every gating check holds ${c.risk}`],
            ['held_back', `Held back ${c.setups - c.risk}`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            data-testid={`intel-decisions-filter-${id}`}
            onClick={() => setFilter(id)}
            className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
              filter === id ? 'border-[#9A86FF]/60 bg-[#9A86FF]/15 text-[#C9BEFF]' : 'border-white/10 text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-[12px] text-slate-500" data-testid="intel-decisions-empty">
          No setup in this view after the last pass.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]" data-testid="intel-decisions-table">
            <thead className={INTEL.label}>
              <tr>
                <th className="py-1 pr-2 font-semibold">Stock</th>
                <th className="py-1 pr-2 font-semibold">Record</th>
                <th className="py-1 pr-2 font-semibold">Stage</th>
                <th className="py-1 pr-2 font-semibold">Gating checks</th>
                <th className="py-1 font-semibold">Votes</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <DecisionRowView key={`${r.symbol}|${r.side}`} r={r} onOpen={onOpen} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > FIRST_ROWS && (
        <button
          type="button"
          data-testid="intel-decisions-show-all"
          onClick={() => setShowAll((v) => !v)}
          className="mt-2 rounded-md border border-white/10 px-2.5 py-1 text-[11.5px] text-slate-300 hover:border-white/25"
        >
          {showAll ? `Show the first ${FIRST_ROWS}` : `Show all ${rows.length}`}
        </button>
      )}
    </Panel>
  );
}

function Count({ n, label, testId }: { n: number; label: string; testId: string }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-[#060A14]/60 px-3 py-2">
      <div className={`text-[20px] font-semibold text-slate-100 ${INTEL.mono}`} data-testid={testId}>
        {n}
      </div>
      <div className="text-[11px] text-slate-500">{label}</div>
    </div>
  );
}

function DecisionRowView({ r, onOpen }: { r: DecisionRow; onOpen: (symbol: string, side: BoardSide) => void }) {
  return (
    <tr
      className="cursor-pointer border-t border-white/[0.05] align-top hover:bg-white/[0.03]"
      data-testid="intel-decision-row"
      data-symbol={r.symbol}
      data-side={r.side}
      data-stage={r.stage}
      onClick={() => onOpen(r.symbol, r.side)}
    >
      <td className="py-1.5 pr-2">
        <button type="button" className="text-left font-semibold text-slate-100 hover:underline" onClick={(e) => (e.stopPropagation(), onOpen(r.symbol, r.side))}>
          {r.symbol}
        </button>
        <div className="text-[10.5px] text-slate-500">
          <span className={r.side === 'bull' ? 'text-[#7CF0B8]' : 'text-[#FF9AAB]'}>{r.side === 'bull' ? 'Bullish structure' : 'Bearish structure'}</span>
          {r.sector ? ` · ${r.sector}` : ''}
        </div>
      </td>
      <td className="py-1.5 pr-2 text-slate-300">{r.stateLabel}</td>
      <td className="py-1.5 pr-2">
        <Badge tone={STAGE_TONE[r.stage]}>{STAGE_N[r.stage]}</Badge>
        <div className="mt-0.5 text-[10.5px] text-slate-500">{r.stageLabel}</div>
      </td>
      <td className="py-1.5 pr-2">
        <span className={`text-slate-200 ${INTEL.mono}`} data-testid="intel-decision-gate">
          {r.gate.held}/{r.gate.of}
        </span>
        {r.gate.blocking.length > 0 && (
          <ul className="mt-0.5 space-y-0.5 text-[10.5px] text-slate-400" data-testid="intel-decision-blocking">
            {r.gate.blocking.map((b) => (
              <li key={b.key}>
                <span className="text-slate-500">{agentCode(b.agent)}</span> {b.label}: {b.result === 'fail' ? 'does not hold' : 'not assessed'}
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className={`py-1.5 text-[11px] text-slate-400 ${INTEL.mono}`} data-testid="intel-decision-votes">
        <span className="text-[#7CF0B8]">{r.votes.agree}</span> agree · <span className="text-[#FF9AAB]">{r.votes.disagree}</span> disagree ·{' '}
        {r.votes.abstain} no input
      </td>
    </tr>
  );
}
