'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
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
import { FeedReadBanner } from './LiveStatus';
import { StageSection } from './stage/StageSection';
import { Notice } from './stage/light';
import { INTEL, fmtTimeIst } from './ui';

/**
 * StartOva Intelligence. The first screen is the market stage: every F&O stock
 * as one line from its previous close, joined to ranked panels, with search
 * and filters. Opening a stock goes to its record below: the chart with the
 * structure engine's event markers, the evidence record and the agents' votes.
 * Under that sit the open setups, the last pass, the index brief, market
 * breadth, activity and the agents. Phase 4 of the stage plan moves those into
 * a focus view and a drawer.
 */
/** A symbol in a link: the same character set the API accepts for /workstation/evidence. */
const LINKED_SYMBOL = /^[A-Z0-9&_-]{1,30}$/;

/** Smooth only for people who have not asked for less motion. */
const scrollMode = (): ScrollBehavior => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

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
  const record = useRef<HTMLDivElement>(null);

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
  const marketQ = useWorkstationMarket();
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
  /** From the stage, the list or a setup row: put the stock in the panels below and go to them. */
  const openRecord = (symbol: string, side: BoardSide) => {
    setChartIndex(null);
    setEvidence({ symbol, side });
    record.current?.scrollIntoView({ behavior: scrollMode() });
  };
  // A link that names a stock wants its record, not the top of the stage.
  useEffect(() => {
    if (LINKED_SYMBOL.test(linked)) record.current?.scrollIntoView();
  }, [linked]);

  return (
    <div className={`${INTEL.page} min-h-full`} data-testid="intel-screen">
      <StageSection
        onOpen={openRecord}
        bar={(sectors) => (
          <CommandBar reference={quotes.get('NIFTY')} quotesFailed={quotesFailed}>
            {sectors}
          </CommandBar>
        )}
        notices={
          <>
            <FeedReadBanner />
            {intelOk?.stale && (
              <Notice testId="intel-feed-stale-banner">
                Market feed stale: no F&amp;O stock has ticked since {fmtTimeIst(intelOk.newestTickAt)} IST while the market is open. The stage is
                frozen at that snapshot and is not live.
              </Notice>
            )}
          </>
        }
      />

      <div ref={record} id="intel-record" className="mx-auto max-w-[1680px] space-y-4 px-3 py-4 sm:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className={`text-[17px] ${INTEL.heading}`} data-testid="intel-record-title">
            {chartIndex ?? evidenceSymbol ?? 'No stock open'}
          </h2>
          <button
            type="button"
            data-testid="intel-back-to-stage"
            className="rounded-lg border border-white/15 px-3 py-1 text-[13px] text-slate-200 hover:bg-white/5"
            onClick={() => record.current?.previousElementSibling?.scrollIntoView({ behavior: scrollMode() })}
          >
            Back to the stage
          </button>
        </div>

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

        {/* Every open setup from the last finished pass, and what holds each one back. A row opens its record above. */}
        <DecisionBoard onOpen={openRecord} />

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

        <MarketRail quotes={quotes} loading={quotesLoading} failed={quotesFailed} selected={selected} onSelect={setSelected} now={now} />

        <MarketBrief market={market} quote={quotes.get(market.symbol)} now={now} intel={intelOk} onChart={setChartIndex} />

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
      </div>
    </div>
  );
}
