'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { LiveQuote } from '@/lib/marketData';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { usePipeline, useRailQuotes, useWorkstationAgents, useWorkstationCore, useWorkstationMarket } from '@/lib/intelligence/api';
import { useIntelligenceLive } from '@/lib/intelligence/live';
import { QUOTED_SYMBOLS, RAIL_MARKETS, mergeRailQuotes, structureFunnel, type BoardSide } from '@/lib/intelligence/model';
import { ActivityStream } from './ActivityStream';
import { AgentNetwork } from './AgentNetwork';
import { AgentVotesPanel } from './AgentVotesPanel';
import { ChartWorkspace } from './ChartWorkspace';
import { CommandBar } from './CommandBar';
import { DecisionBoard } from './DecisionBoard';
import { EvidenceRecordPanel } from './EvidenceRecordPanel';
import { MarketBrief, MarketRail } from './MarketRail';
import { MarketIntelPanel } from './MarketIntelPanel';
import { PaperAutopilotPanel } from './PaperAutopilotPanel';
import { IntelligenceCore } from './IntelligenceCore';
import { FeedReadBanner, LiveStatus } from './LiveStatus';
import { StrengthBoard } from './StrengthBoard';
import { INTEL, fmtTimeIst } from './ui';

/**
 * StartOva Intelligence: one screen, read in the trader's order. Market first,
 * then side, then the shortlist, then the zone and the decision, with the
 * agents that produced it in view the whole time (design artifact, System board).
 *
 * Milestone 1 wires what the platform can already back: the command bar, the
 * market rail and brief prices, the Intelligence core's agent states and run
 * counts, the activity stream and the agent network. Milestone 2 adds the
 * Bullish Strength / Bearish Strength boards, market intelligence (breadth,
 * sectors, index strength) and stage 01 counts, all from one server snapshot
 * of the live feed. Milestone 4 adds the evidence record for the row a
 * customer opens (or the top Bullish Strength row until they do), and
 * milestone 5 charts that symbol with the structure engine's event markers.
 * Every other
 * panel keeps its place in the layout and says what it needs, so the gaps
 * stay visible.
 */
/** A symbol in a link: the same character set the API accepts for /workstation/evidence. */
const LINKED_SYMBOL = /^[A-Z0-9&_-]{1,30}$/;

export function IntelligenceScreen() {
  const [selected, setSelected] = useState('NIFTY');
  const [openAgent, setOpenAgent] = useState<string | null>(null);
  // `?symbol=` (from Research's Structure section) opens that symbol's record; otherwise the top row.
  const params = useSearchParams();
  const linked = (params.get('symbol') ?? '').trim().toUpperCase();
  const [evidence, setEvidence] = useState<{ symbol: string; side: BoardSide | null } | null>(() =>
    LINKED_SYMBOL.test(linked) ? { symbol: linked, side: null } : null,
  );
  // An index put on the chart from the market brief. Opening a board row puts that stock back.
  const [chartIndex, setChartIndex] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // The boards show the top 25 each until the customer asks for every stock (or searches).
  const [rowsMode, setRowsMode] = useState<'top' | 'all'>('top');

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  // M6: change notices pushed from the API; the screen's polling slows while they arrive.
  useIntelligenceLive(true);
  const quotesQ = useRailQuotes(QUOTED_SYMBOLS);
  // The live-feed bridge, over the one shared connection the ticker and dashboard use.
  const feed = useDhanLiveFeed();
  const agentsQ = useWorkstationAgents();
  const coreQ = useWorkstationCore();
  const marketQ = useWorkstationMarket(rowsMode);
  const pipelineQ = usePipeline();
  const intelOk = marketQ.data?.status === 'ok' ? marketQ.data : null;
  const todayIst = new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  // Bridge prices first; the API's stored quote only where the bridge has none (labelled by its own source).
  const quotes = useMemo(
    () => mergeRailQuotes(QUOTED_SYMBOLS, quotesQ.data, feed.quotes || feed.commodities ? [...(feed.quotes ?? []), ...(feed.commodities ?? [])] : null) as Map<string, LiveQuote>,
    [quotesQ.data, feed.quotes, feed.commodities],
  );
  // Feed freshness for the core: the newest tick the bridge reported for a headline index.
  const feedTickAt = useMemo(() => {
    let newest: string | null = null;
    for (const q of feed.quotes ?? []) if (q.updatedAt && (!newest || q.updatedAt > newest)) newest = q.updatedAt;
    return newest;
  }, [feed.quotes]);
  const quotesFailed = quotesQ.isError && feed.status === 'unreachable';
  const quotesLoading = quotes.size === 0 && (quotesQ.isLoading || feed.status === 'loading');

  const market = RAIL_MARKETS.find((m) => m.symbol === selected) ?? RAIL_MARKETS[0];
  // Until a row is opened, the evidence panel follows the top Bullish Strength row.
  const evidenceSymbol = evidence?.symbol ?? intelOk?.boards.bull.rows[0]?.symbol ?? null;
  const onEvidence = (symbol: string, side: BoardSide) => {
    setChartIndex(null);
    setEvidence({ symbol, side });
  };

  return (
    <div className={`${INTEL.page} min-h-full`} data-testid="intel-screen">
      <main className="mx-auto max-w-[1680px] space-y-4 px-3 py-4 sm:px-5">
        <CommandBar reference={quotes.get('NIFTY')} quotesFailed={quotesFailed} />
        <LiveStatus />
        <FeedReadBanner />

        {intelOk?.stale && (
          <div
            role="status"
            data-testid="intel-feed-stale-banner"
            className="rounded-xl border border-amber-400/30 bg-amber-400/[0.07] px-4 py-2.5 text-[12.5px] text-amber-100"
          >
            Market feed stale: no F&amp;O stock has ticked since {fmtTimeIst(intelOk.newestTickAt)} IST while the market is open. Breadth,
            sectors and both boards below are frozen at that snapshot and are not live.
          </div>
        )}

        <MarketRail
          quotes={quotes}
          loading={quotesLoading}
          failed={quotesFailed}
          selected={selected}
          onSelect={setSelected}
          now={now}
        />

        <MarketBrief market={market} quote={quotes.get(market.symbol)} now={now} intel={intelOk} onChart={setChartIndex} />

        {/* The triptych: the AI core sits between the boards on purpose. Under
            1320 px the core moves above the boards; under 820 px everything stacks. */}
        <div className="grid gap-4 min-[1320px]:grid-cols-[1fr_minmax(380px,0.95fr)_1fr]">
          <div className="order-2 min-[1320px]:order-1">
            <StrengthBoard
              side="bull"
              intel={marketQ.data}
              loading={marketQ.isLoading}
              failed={marketQ.isError}
              fetchedAt={marketQ.dataUpdatedAt}
              todayIst={todayIst}
              evidenceSymbol={evidenceSymbol}
              onEvidence={onEvidence}
              showAll={rowsMode === 'all'}
              onShowAll={(all) => setRowsMode(all ? 'all' : 'top')}
              onChartIndex={setChartIndex}
            />
          </div>
          <div className="order-1 min-[1320px]:order-2">
            <IntelligenceCore
              agents={agentsQ.data}
              core={coreQ.data}
              agentsFailed={agentsQ.isError}
              coreFailed={coreQ.isError}
              pipeline={pipelineQ.data}
              pipelineFailed={pipelineQ.isError}
              feedStatus={feed.status}
              feedTickAt={feedTickAt}
              onOpenAgent={setOpenAgent}
              structure={structureFunnel(intelOk?.boards)}
            />
          </div>
          <div className="order-3">
            <StrengthBoard
              side="bear"
              intel={marketQ.data}
              loading={marketQ.isLoading}
              failed={marketQ.isError}
              fetchedAt={marketQ.dataUpdatedAt}
              todayIst={todayIst}
              evidenceSymbol={evidenceSymbol}
              onEvidence={onEvidence}
              showAll={rowsMode === 'all'}
              onShowAll={(all) => setRowsMode(all ? 'all' : 'top')}
              onChartIndex={setChartIndex}
            />
          </div>
        </div>

        {/* Every open setup from the last finished pass, and what holds each one back. A row opens its record below. */}
        <DecisionBoard onOpen={onEvidence} />

        <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
          {/* Milestone 5: the evidence symbol on StartOva's chart, with event
              markers only (no zone edges or levels for customers). */}
          <ChartWorkspace symbol={chartIndex ?? evidenceSymbol} now={now} />
          {/* Milestone 4: the evidence record. Its checks and record history
              cover what the Conditions and reasoning-timeline placeholders held. */}
          <EvidenceRecordPanel
            symbol={evidenceSymbol}
            side={evidence?.side ?? null}
            onSide={(side) => evidenceSymbol && setEvidence({ symbol: evidenceSymbol, side })}
            onSymbol={(symbol) => {
              setChartIndex(null);
              setEvidence({ symbol, side: null });
            }}
          />
        </div>

        {/* Each pipeline agent's vote on the open record: its check, read as agree / disagree / no input. */}
        <AgentVotesPanel symbol={evidenceSymbol} side={evidence?.side ?? null} />

        {/* M5 phase 4: renders nothing unless the platform switch PAPER_AUTOPILOT is on. */}
        <PaperAutopilotPanel />

        <div className="grid gap-4 xl:grid-cols-2">
          <MarketIntelPanel intel={marketQ.data} loading={marketQ.isLoading} failed={marketQ.isError} todayIst={todayIst} />
          <ActivityStream agents={agentsQ.data ?? []} />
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
            No confidence percentages: ranking calibration is not established, so StartOva shows evidence counts and agent agreement (a count
            of votes) instead. Structure uses completed candles only; the forming candle is never used to confirm or invalidate.
          </p>
          <p>Paper only. StartOva never places a real order. Research and simulation, not investment advice.</p>
        </footer>
      </main>
    </div>
  );
}
