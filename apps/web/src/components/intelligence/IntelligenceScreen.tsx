'use client';

import { useEffect, useMemo, useState } from 'react';
import type { LiveQuote } from '@/lib/marketData';
import { useRailQuotes, useWorkstationAgents, useWorkstationCore } from '@/lib/intelligence/api';
import { QUOTED_SYMBOLS, RAIL_MARKETS } from '@/lib/intelligence/model';
import { ActivityStream } from './ActivityStream';
import { AgentNetwork } from './AgentNetwork';
import { CommandBar } from './CommandBar';
import { MarketBrief, MarketRail } from './MarketRail';
import { SentinelCore } from './SentinelCore';
import { INTEL, NotBuiltYet, Panel } from './ui';

/**
 * StartOva Intelligence: one screen, read in the trader's order. Market first,
 * then side, then the shortlist, then the zone and the decision, with the
 * agents that produced it in view the whole time (design artifact, System board).
 *
 * Milestone 1 wires what the platform can already back: the command bar, the
 * market rail and brief prices, the Sentinel core's agent states and run
 * counts, the activity stream and the agent network. Every other panel keeps
 * its place in the layout and says what it needs, so the gaps stay visible.
 */
export function IntelligenceScreen() {
  const [selected, setSelected] = useState('NIFTY');
  const [openAgent, setOpenAgent] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  const quotesQ = useRailQuotes(QUOTED_SYMBOLS);
  const agentsQ = useWorkstationAgents();
  const coreQ = useWorkstationCore();

  const quotes = useMemo(() => {
    const m = new Map<string, LiveQuote>();
    for (const q of quotesQ.data ?? []) m.set(q.symbol, q);
    return m;
  }, [quotesQ.data]);

  const market = RAIL_MARKETS.find((m) => m.symbol === selected) ?? RAIL_MARKETS[0];

  return (
    <div className={`${INTEL.page} min-h-full`} data-testid="intel-screen">
      <main className="mx-auto max-w-[1680px] space-y-4 px-3 py-4 sm:px-5">
        <CommandBar reference={quotes.get('NIFTY')} quotesFailed={quotesQ.isError} />

        <MarketRail
          quotes={quotes}
          loading={quotesQ.isLoading}
          failed={quotesQ.isError}
          selected={selected}
          onSelect={setSelected}
          now={now}
        />

        <MarketBrief market={market} quote={quotes.get(market.symbol)} now={now} />

        {/* The triptych: the AI core sits between the boards on purpose. Under
            1320 px the core moves above the boards; under 820 px everything stacks. */}
        <div className="grid gap-4 min-[1320px]:grid-cols-[1fr_minmax(380px,0.95fr)_1fr]">
          <div className="order-2 min-[1320px]:order-1">
            <BoardPending side="bull" />
          </div>
          <div className="order-1 min-[1320px]:order-2">
            <SentinelCore
              agents={agentsQ.data}
              core={coreQ.data}
              agentsFailed={agentsQ.isError}
              coreFailed={coreQ.isError}
              onOpenAgent={setOpenAgent}
            />
          </div>
          <div className="order-3">
            <BoardPending side="bear" />
          </div>
        </div>

        <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
          <Panel title="Chart workspace" testId="intel-chart-workspace">
            <NotBuiltYet
              what="The selected instrument on StartOva's chart, with order blocks, fair value gaps, liquidity, BOS / CHoCH and VWAP overlays. The forming candle is excluded."
              needs="the structure engine's zone store, then overlay primitives on the existing lightweight-charts component."
              milestone="Milestone 5"
            />
          </Panel>
          <Panel title="Sentinel decision" testId="intel-decision">
            <NotBuiltYet
              what="The setup's state, the checks behind it and the agent evidence, as a persisted decision record."
              needs="DecisionRecord persistence (states, reason codes, snapshot id, rule version). How levels and the paper action are shown is an open owner decision."
              milestone="Milestone 4"
            />
          </Panel>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Panel title="Conditions" testId="intel-conditions">
            <NotBuiltYet what="The structure checks for the selected setup, each with its evidence." needs="the structure engine and decision records." milestone="Milestones 3–4" />
          </Panel>
          <Panel title="Agent evidence" testId="intel-agent-evidence">
            <NotBuiltYet what="Each agent's verdict on the selected setup: agrees, disagrees or no input." needs="decision records that store agent votes." milestone="Milestone 4" />
          </Panel>
          <Panel title="Changes · reasoning timeline" testId="intel-timeline">
            <NotBuiltYet what="What changed since the last scan, and the reasoning timeline for the setup." needs="append-only decision records with a previous id." milestone="Milestone 4" />
          </Panel>
        </div>

        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title="Market intelligence" testId="intel-market-intel">
            <NotBuiltYet
              what="Breadth across the F&O universe, the sector heatmap, index strength, and leaders and laggards."
              needs="BreadthSnapshot and SectorSnapshot from one timestamped tick snapshot, and a sector field on instruments."
              milestone="Milestone 2"
            />
          </Panel>
          <ActivityStream />
        </div>

        <AgentNetwork
          agents={agentsQ.data}
          failed={agentsQ.isError}
          loading={agentsQ.isLoading}
          openAgent={openAgent}
          onOpenAgent={setOpenAgent}
          onClose={() => setOpenAgent(null)}
        />

        <footer className="space-y-1 pb-6 text-[11px] text-slate-500">
          <p>
            No confidence percentages: ranking calibration is not established, so StartOva shows evidence counts instead. Structure will use
            completed candles only; the forming candle is never used to confirm or invalidate.
          </p>
          <p>Paper only. StartOva never places a real order. Research and simulation, not investment advice.</p>
        </footer>
      </main>
    </div>
  );
}

function BoardPending({ side }: { side: 'bull' | 'bear' }) {
  const bull = side === 'bull';
  return (
    <section
      data-testid={`intel-board-${side}`}
      className={`h-full rounded-2xl border p-4 ${bull ? 'border-[#2FD68B]/25 bg-[#2FD68B]/[0.02]' : 'border-[#FF5470]/25 bg-[#FF5470]/[0.02]'}`}
    >
      <h2 className={`mb-3 text-[14px] ${INTEL.heading} ${bull ? 'text-[#7CF0B8]' : 'text-[#FF9AAB]'}`}>
        {bull ? '↗ Bullish board' : '↘ Bearish board'}
      </h2>
      <NotBuiltYet
        what={`The ${bull ? 'strongest' : 'weakest'} names in the selected universe, ranked, each with its evidence strip (VWAP, OB, BOS, FVG, sweep, retest, timeframes) and state.`}
        needs="a per-minute ranking snapshot with published strength components and rank deltas. The setup scanner finds setups today but does not rank."
        milestone="Milestone 2"
      />
    </section>
  );
}
