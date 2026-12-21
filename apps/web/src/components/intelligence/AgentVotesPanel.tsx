'use client';

import { useEvidence, type AgentVote } from '@/lib/intelligence/api';
import { agentCode, preferredSide, type BoardSide } from '@/lib/intelligence/model';
import { Badge, INTEL, Panel, Unavailable } from './ui';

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
