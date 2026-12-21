'use client';

import { useEvidence, type AgentVote, type GateView } from '@/lib/intelligence/api';
import { agentCode, preferredSide, type BoardSide } from '@/lib/intelligence/model';
import { Badge, INTEL, Panel, Unavailable, fmtTimeIst } from './ui';

const VOTE_TONE: Record<AgentVote['vote'], 'bull' | 'bear' | 'muted'> = { agree: 'bull', disagree: 'bear', abstain: 'muted' };
const VOTE_LABEL: Record<AgentVote['vote'], string> = { agree: 'agrees', disagree: 'disagrees', abstain: 'no input' };

/**
 * Each pipeline agent's own verdict on the record the customer has open: the
 * check it is responsible for, read as a vote. Agree = its check passed,
 * disagree = it failed, no input = it could not assess. Agreement is the share
 * of the agents that voted which agree. It is a count, not a probability, and
 * never a reason to trade.
 */
export function AgentVotesPanel({ symbol, side: wanted }: { symbol: string | null; side: BoardSide | null }) {
  const q = useEvidence(symbol);
  const title = (
    <span>
      Agent votes{symbol ? <span className="text-slate-400"> · {symbol}</span> : null}
    </span>
  );

  if (!symbol) {
    return (
      <Panel title={title} testId="intel-agent-evidence">
        <p className="text-[12.5px] text-slate-400">Open a row on either strength board to see how each agent voted on its record.</p>
      </Panel>
    );
  }
  if (q.isError && !q.data) {
    return (
      <Panel title={title} testId="intel-agent-evidence">
        <Unavailable what="Agent votes" />
      </Panel>
    );
  }
  const data = q.data;
  if (!data) {
    return (
      <Panel title={title} testId="intel-agent-evidence">
        <p className="text-[12px] text-slate-500">Loading the votes…</p>
      </Panel>
    );
  }
  if (data.status === 'disabled') {
    return (
      <Panel title={title} testId="intel-agent-evidence">
        <p className="text-[12.5px] text-slate-400">Market intelligence is switched off on this deployment until data-display rights are confirmed.</p>
      </Panel>
    );
  }

  const side = preferredSide(data.sides, wanted);
  const s = data.sides[side];
  const sideLabel = side === 'bull' ? 'Bullish structure' : 'Bearish structure';

  if (s.status === 'none') {
    return (
      <Panel title={title} testId="intel-agent-evidence">
        <p className="text-[12.5px] text-slate-400" data-testid="intel-votes-none">
          {sideLabel}: no record, so no agent voted. {s.note}
        </p>
      </Panel>
    );
  }
  const c = s.consensus;
  if (!c) {
    return (
      <Panel title={title} testId="intel-agent-evidence">
        <Unavailable what="Agent votes (this API build does not send them)" />
      </Panel>
    );
  }

  const voted = c.agree + c.disagree;
  return (
    <Panel
      title={title}
      testId="intel-agent-evidence"
      aside={
        <span className={`text-[11px] text-slate-400 ${INTEL.mono}`} data-testid="intel-votes-agreement">
          {c.agreementPct === null ? 'no agent voted' : `${c.agree} of ${voted} agree (${c.agreementPct}%)`}
        </span>
      }
    >
      <p className="mb-2 text-[11.5px] text-slate-400">
        {sideLabel} · {s.status === 'live' ? 'live read' : 'recorded'} · {c.agree} agree, {c.disagree} disagree, {c.abstain} no input. Agreement counts
        votes; it is not a probability and not a reason to trade.
      </p>
      {s.assessedAt && (
        <p className={`mb-2 text-[11px] text-slate-500 ${INTEL.mono}`} data-testid="intel-votes-assessed">
          assessed {fmtTimeIst(s.assessedAt)} IST{s.candleAt ? ` on the ${fmtTimeIst(s.candleAt, false)} IST closed candle` : ''}
        </p>
      )}
      {s.gate && <GateSummary gate={s.gate} />}
      <AgentGroups votes={c.votes} />
      <ul className="grid gap-1.5 sm:grid-cols-2" data-testid="intel-votes">
        {c.votes.map((v) => (
          <li
            key={`${v.agent}:${v.check}`}
            className="flex items-start gap-2 rounded-lg border border-white/[0.06] bg-[#060A14]/60 p-2"
            data-testid={`intel-vote-${v.check}`}
            data-vote={v.vote}
          >
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-[#9A86FF]/50 text-[9px] font-bold text-[#C9BEFF]">
              {agentCode(v.agent)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-[12px] text-slate-200">{v.label}</span>
                <Badge tone={VOTE_TONE[v.vote]}>{VOTE_LABEL[v.vote]}</Badge>
              </span>
              <span className="block text-[11px] leading-snug text-slate-500">{v.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/**
 * The four gating checks the zone paper agent gates on: how many hold, and,
 * when not all do, which ones hold the record back and why. What has to happen
 * next is in the evidence record's "what would move it on".
 */
function GateSummary({ gate }: { gate: GateView }) {
  return (
    <div
      className={`mb-2 rounded-lg border p-2 text-[11.5px] ${gate.allHeld ? 'border-[#2FD68B]/30 bg-[#2FD68B]/[0.04]' : 'border-amber-400/30 bg-amber-400/[0.04]'}`}
      data-testid="intel-votes-gate"
      data-held={gate.held}
      data-of={gate.of}
    >
      <p className="text-slate-200">
        Gating checks: <span className={INTEL.mono}>{gate.held} of {gate.of}</span> hold
        {gate.allHeld ? '. Nothing in the gating checks holds this record back.' : '. Held back by:'}
      </p>
      {!gate.allHeld && (
        <ul className="mt-1 space-y-0.5 text-slate-400" data-testid="intel-votes-blocking">
          {gate.blocking.map((b) => (
            <li key={b.key} data-check={b.key}>
              <span className="text-slate-500">{agentCode(b.agent)}</span> {b.label}: {b.detail}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Which agents agree and which disagree, by name, before the per-check detail. */
function AgentGroups({ votes }: { votes: AgentVote[] }) {
  const names = (v: AgentVote['vote']) => Array.from(new Set(votes.filter((x) => x.vote === v).map((x) => agentCode(x.agent))));
  const agree = names('agree');
  const disagree = names('disagree');
  const abstain = names('abstain');
  return (
    <p className="mb-2 text-[11.5px] text-slate-400" data-testid="intel-votes-groups">
      <span className="text-[#7CF0B8]">Agree</span> {agree.length ? agree.join(', ') : 'none'} ·{' '}
      <span className="text-[#FF9AAB]">Disagree</span> {disagree.length ? disagree.join(', ') : 'none'}
      {abstain.length > 0 && (
        <>
          {' '}
          · No input {abstain.join(', ')}
        </>
      )}
    </p>
  );
}
