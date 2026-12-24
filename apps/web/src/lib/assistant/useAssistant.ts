'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useWorkspaceStore, type ChartTimeframe } from '../store/workspaceStore';
import { DETECTORS } from '../charts/detectors';
import { INDICATORS, isRefusal } from '@startova/indicators';
import { summarizeIndicator, toIndicatorDrawings } from '../charts/indicatorDrawings';
import { getVelaController, velaIndicatorLabel } from '../charts/vela/chartControl';
import { resolveExpiry } from '../options/expiry';
import { fetchQuotes, type LiveQuote } from '../marketData';
import { fetchDhanQuotes } from '../dhanLiveFeed';
import { planUtterance, type MultiStepPlan, type PlanStep } from './planner';
import { narrate } from './narration';
import { ASSISTANT_NAME } from './identity';
import { riskOf } from './safety';
import { askBrain, type BrainPlan } from './brain';
import {
  quotaExhaustedMessage,
  restoreTodayConversation,
  shouldPreferChat,
  streamChatTurn,
  type ChatPageContext,
} from './chatClient';
import { fetchPersona, readLocalPersonaName } from './persona';
import { traceLine, verifyAction, type WorkspaceSnapshot } from './verify';
import type { QuoteAsk } from './quotes';
import { formatBreadth, formatCashFlow, formatPositioning } from './flows';
import { fetchMarketAnalysis, formatObservation, observationSteps } from './analysis';
import { runStudy } from '../charts/studies/run';
import { rememberStep, takeReplaced, takeStep } from '../charts/taraSteps';
import { AVERAGE_TYPES, averageLength } from '../charts/vela/chartControl';
import { fetchBreadth, fetchFiiDii, fetchParticipantOi } from '../sentinel/nse';
import type { AssistantAction, AssistantIntent, RefusalReason } from './types';

/**
 * The assistant's execution half — turns a resolved plan into actual changes
 * to the running application (STARTOVA-ASSISTANT.md §5, "full application
 * control"), and keeps the conversation transcript.
 *
 * Resolution (lib/assistant/router.ts) is pure and framework-free; everything
 * that needs React or the Next router lives here. That split is what makes the
 * command grammar testable without mounting a component.
 */

export interface AssistantTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /**
   * Comet-style trace of what the agent actually did to the workspace, already
   * filtered for the active narration mode. Empty in silent mode — `rawSteps`
   * keeps the record regardless.
   */
  steps?: string[];
  /** Always populated. Silent mode hides `steps`, never this. */
  rawSteps?: string[];
  intent?: AssistantIntent;
  refusalReason?: RefusalReason;
  /** Not an answer: the day's questions are used, or the server could not be reached. */
  fault?: 'quota' | 'unreachable';
  disclaimer?: boolean;
  /**
   * Set on the turn that is waiting for a yes/no. The dock renders the plan and
   * the reason instead of executing anything — see `safety.ts`.
   */
  pendingPlan?: MultiStepPlan;
  /** Per-step outcome, shown after a multi-step plan runs. */
  planSteps?: PlanStep[];
  /** This answer belongs to a drawing: its words wait until the star has finished. */
  draws?: boolean;
  /** True while SSE tokens are actively streaming into this turn. */
  streaming?: boolean;
}

/**
 * Used only when the user named no timeframe AND there is no active workspace
 * tab to read one from (every tab carries a `chartTimeframe`). It matches the engine's
 * own `SNAPSHOT_INTERVAL`, so the assistant's fallback and Sentinel's own
 * observation describe the same bars, and the reply always states which
 * interval was actually measured.
 */
const DEFAULT_ANALYSIS_TIMEFRAME: ChartTimeframe = '15m';

let turnSeq = 0;
function turnId(): string {
  // Client-only, same reasoning as workspaceStore's newTab id generator.
  return `t${++turnSeq}-${Math.random().toString(36).slice(2, 7)}`;
}

// ---------------------------------------------------------------------------
// Quote formatting
// ---------------------------------------------------------------------------

const inr = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const MARKET_PHASE: Record<LiveQuote['marketStatus'], string> = {
  'pre-open': 'Pre-open',
  open: 'Market open',
  closed: 'Market closed',
};

/**
 * Turn quotes into the assistant's answer.
 *
 * Two rules, both non-negotiable:
 *
 * 1. **State the source.** `LiveQuote.source` varies per row on the same
 *    response — indices come back `simulated` from our own engine while liquid
 *    equities come back `dhan`. Presenting both as "the price" without saying
 *    which is which is precisely the fabrication problem the repo already
 *    fixed for candles. Simulated rows say so in plain words.
 * 2. **Report, don't interpret.** Numbers, phase, timestamp. No "holding up
 *    well", no "approaching resistance" — that is the analysis agents' job
 *    (`STARTOVA-AI.md` §3) and this function must not quietly become them.
 */
/**
 * Get quotes from the SAME place the rest of the workspace gets them.
 *
 * ── THE MISTAKE THIS FUNCTION EXISTS TO PREVENT ────────────────────────────
 *
 * There are two market-data clients in this app and they return different
 * numbers for the same symbol at the same moment:
 *
 * - `dhanLiveFeed.ts` → the live-feed bridge on :4600. Real broker ticks.
 *   NIFTY 24,583.80. Used by IndexOverview, Ticker, MarketMovers,
 *   SectorHeatmap, TrendingStocks, WatchlistWidget, MarketsWorkspace,
 *   CommodityMarkets, DashboardHero and SentinelLiveCharts — i.e. everything
 *   the user can actually see.
 * - `marketData.ts` → services/api's DB-backed routes, whose rows come from
 *   the Simulated Market Data Engine. NIFTY 24,850, `source: 'simulated'`.
 *
 * The assistant was first wired to the second one. It answered "24,850" while
 * the tile two centimetres away said "24,583.80", which is worse than refusing
 * to answer: it makes the app look like it is guessing. An assistant that
 * contradicts the screen is not a feature.
 *
 * So: live bridge first, simulated engine only as a labelled fallback. If both
 * fail the caller says so rather than inventing a number.
 */
interface AssistantQuote {
  symbol: string;
  displayName: string;
  ltp: number;
  change: number;
  changePct: number;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  bid: number | null;
  ask: number | null;
  volume: number | null;
  updatedAt: string | null;
  marketStatus: LiveQuote['marketStatus'];
  source: string;
}

async function loadQuotes(symbols: string[]): Promise<AssistantQuote[]> {
  const wanted = new Set(symbols.map((s) => s.toUpperCase()));

  try {
    const snap = await fetchDhanQuotes();
    const all = [...snap.indices, ...snap.stocks, ...snap.etfs, ...snap.commodities];
    // A quote with no observed price is dropped, not defaulted. The assistant
    // states numbers to a trader; "NIFTY is at 0" is worse than "I don't have a
    // price for NIFTY", and the fall-through below reaches the simulated engine
    // or says so. The bridge already carries the LAST VALID price forward, so
    // this only excludes instruments genuinely never observed.
    const hits = all.filter(
      (q): q is typeof q & { ltp: number; change: number; changePct: number } =>
        wanted.has(q.symbol.toUpperCase()) && typeof q.ltp === 'number' && typeof q.change === 'number' && typeof q.changePct === 'number',
    );
    if (hits.length) {
      // Preserve null fields honestly: the bridge leaves open/high/low/close,
      // volume and updatedAt nullable when not yet reported in this session.
      // Never substitute ltp, 0 or Date.now() for missing market data.
      return hits.map<AssistantQuote>((q) => ({
        symbol: q.symbol,
        displayName: q.displayName,
        ltp: q.ltp,
        change: q.change,
        changePct: q.changePct,
        open: typeof q.open === 'number' ? q.open : null,
        high: typeof q.high === 'number' ? q.high : null,
        low: typeof q.low === 'number' ? q.low : null,
        close: typeof q.close === 'number' ? q.close : null,
        bid: typeof q.bid === 'number' ? q.bid : null,
        ask: typeof q.ask === 'number' ? q.ask : null,
        volume: typeof q.volume === 'number' ? q.volume : null,
        updatedAt: typeof q.updatedAt === 'string' && q.updatedAt ? q.updatedAt : null,
        marketStatus: q.marketStatus,
        source: q.source,
      }));
    }
  } catch {
    // Bridge down or symbol not carried — fall through.
  }

  return fetchQuotes(symbols);
}

function fmtOptInr(v: number | null): string {
  return v === null ? 'not reported' : inr.format(v);
}

function formatQuotes(quotes: AssistantQuote[], ask: QuoteAsk): string {
  const lines: string[] = [];

  for (const q of quotes) {
    const sign = q.change >= 0 ? '+' : '';
    lines.push(`**${q.displayName}** — ${inr.format(q.ltp)}`);
    lines.push(`${sign}${inr.format(q.change)} (${sign}${q.changePct.toFixed(2)}%)`);

    if (ask === 'range' || ask === 'volume') {
      lines.push(
        `Open ${fmtOptInr(q.open)} · High ${fmtOptInr(q.high)} · Low ${fmtOptInr(q.low)} · Prev close ${fmtOptInr(q.close)}`,
      );
    }
    if (ask === 'volume') {
      lines.push(
        `Volume ${q.volume === null ? 'not reported' : new Intl.NumberFormat('en-IN').format(q.volume)}`,
      );
    }

    const when = q.updatedAt
      ? `as of ${new Date(q.updatedAt).toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
        })}`
      : 'timestamp not reported';
    const provenance =
      q.source === 'simulated'
        ? "StartOva's simulated market engine — not a live exchange feed"
        : `live feed (${q.source})`;
    lines.push(`${MARKET_PHASE[q.marketStatus]} · ${provenance} · ${when}`);
    lines.push('');
  }

  return lines.join('\n').trimEnd();
}

/**
 * Read-only workspace context sent with a brain request, so the model can
 * resolve "here", "this" and "back". Deliberately minimal: no positions, no
 * orders, no P&L, no credentials. The brain's job is to understand a sentence,
 * not to be trusted with the account.
 */
function contextSnapshot(): Record<string, unknown> {
  const s = useWorkspaceStore.getState();
  // The selected symbol is per workspace TAB, not global — reading a top-level
  // field would silently send null and cost the brain the antecedent for "it".
  const activeTab = s.workspaceTabs.find((t) => t.id === s.activeTabId);
  return {
    route: typeof window !== 'undefined' ? window.location.pathname : null,
    selectedSymbol: activeTab?.selectedSymbol ?? null,
    // The interval the active tab's chart is on, so "analyse this chart" has an
    // antecedent the model can resolve. Read from the tab's own field, never
    // parsed out of `chartSeries.seriesKey` — that string's format belongs to
    // the drawing-staleness invariant and is `SYMBOL|contract|timeframe` for an
    // option chart, where the naive split returns the contract.
    chartTimeframe: activeTab?.chartTimeframe ?? null,
    theme: s.theme,
    // The chart actually on screen, as `useActiveChart` published it.
    //
    // Distinct from `selectedSymbol`/`chartTimeframe` above, which are the
    // active TAB's settings and are set whether or not a chart is rendered —
    // they say what the workspace is pointed at, not what the user is looking
    // at. This says what is on screen: the TradingView pane on /markets
    // appears here and in neither field above, and an option contract chart
    // appears as the contract rather than as its underlying.
    //
    // Read-only context, exactly like `route` and `theme`. It widens nothing:
    // the action vocabulary the model may answer with is the closed allowlist
    // in `brain.ts` and is untouched by anything added here.
    chart: s.chartContext
      ? {
          symbol: s.chartContext.symbol,
          venue: s.chartContext.venue,
          timeframe: s.chartContext.timeframe,
          surface: s.chartContext.surface,
          dataMode: s.chartContext.dataMode,
          barCount: s.chartContext.barCount,
          drawable: s.chartContext.drawable,
          activeIndicators: getVelaController(s.chartContext.seriesKey)?.listIndicators() ?? [],
        }
      : null,
  };
}

function buildChatPageContext(): ChatPageContext {
  const s = useWorkspaceStore.getState();
  const activeTab = s.workspaceTabs.find((t) => t.id === s.activeTabId);
  const indicators = s.chartContext
    ? getVelaController(s.chartContext.seriesKey)?.listIndicators() ?? []
    : [];
  const ctx: ChatPageContext = {
    route: typeof window !== 'undefined' ? window.location.pathname : undefined,
    symbol: s.chartContext?.symbol ?? activeTab?.selectedSymbol ?? undefined,
    timeframe: s.chartContext?.timeframe ?? activeTab?.chartTimeframe ?? undefined,
    indicators: indicators.length ? indicators.slice(0, 12) : undefined,
  };
  return ctx;
}

/** The study that ran last. The check reads it, so "looked, found nothing" is not called a failure. */
let lastStudy: { id: string; drew: boolean } | null = null;

/** Lengths for "one more average", in the order people usually add them. */
const USUAL_AVERAGES = [20, 50, 10, 100, 200] as const;
/** More averages than this on one chart can no longer be read. */
const MOST_AVERAGES = 3;

/**
 * What the workspace ACTUALLY looks like, read after a plan has run.
 *
 * Deliberately reads the store fresh via `getState()` rather than through a
 * hook: this is called from inside a timer callback after execution, and a
 * value captured at render time would be exactly the stale snapshot that makes
 * a verifier agree with the plan instead of with the screen.
 */
function workspaceSnapshot(): WorkspaceSnapshot {
  const s = useWorkspaceStore.getState();
  const tab = s.workspaceTabs.find((t) => t.id === s.activeTabId);
  return {
    route: typeof window !== 'undefined' ? window.location.pathname : null,
    selectedSymbol: tab?.selectedSymbol ?? null,
    chartTimeframe: tab?.chartTimeframe ?? null,
    theme: s.theme,
    visiblePanels: s.tradeLayout.panels.filter((p) => p.open).map((p) => p.kind),
    drawingTags: Array.from(new Set((s.chartDrawings?.drawings ?? []).map((d) => d.tag))),
    drawingSources: Array.from(
      new Set((s.chartDrawings?.drawings ?? []).flatMap((d) => (d.source ? [d.source] : []))),
    ),
    lastStudy,
    chartOnScreen: s.chartSeries !== null,
    chartSeriesKey: s.chartContext?.seriesKey ?? null,
    chartDrawable: s.chartContext?.drawable ?? false,
    drawingsSeriesKey: s.chartDrawings?.seriesKey ?? null,
    velaControllerSeriesKey: getVelaController(s.chartContext?.seriesKey)?.seriesKey ?? null,
    velaIndicators: getVelaController(s.chartContext?.seriesKey)?.listIndicators() ?? [],
  };
}

/**
 * How long to wait before reading state back.
 *
 * `router.push` is asynchronous and the store commits on the next tick, so
 * verifying immediately would report every navigation as failed. This is a
 * settle delay, not a poll: one read, and whatever is true then is what the
 * trace says. Long enough for a client-side route change, short enough that the
 * trace does not visibly rewrite itself under the user's eyes.
 */
const VERIFY_SETTLE_MS = 350;

/** Turn a brain reply into transcript turns. */
function brainTurns(brain: BrainPlan, mode: ReturnType<typeof narrate> extends never ? never : Parameters<typeof narrate>[0]): AssistantTurn[] {
  if (brain.unsupported) {
    return [{ id: turnId(), role: 'assistant', text: brain.unsupported, intent: 'command' }];
  }
  if (brain.needsAnalysis) {
    return [
      {
        id: turnId(),
        role: 'assistant',
        intent: 'analysis',
        disclaimer: true,
        text: "That needs the analysis agents — reading chart structure and interpreting option data is the next phase. I won't improvise an answer.",
        steps: mode === 'silent' ? [] : ['Classified → market analysis'],
        rawSteps: ['Classified → market analysis'],
      },
    ];
  }
  if (!brain.steps.length) return [];

  const trace = [
    ...brain.steps.map((s) => `· ${s.describe}`),
    ...(brain.dropped > 0 ? [`${brain.dropped} suggested action(s) were not permitted and were discarded`] : []),
  ];
  return [
    {
      id: turnId(),
      role: 'assistant',
      text: brain.goal || 'Done.',
      steps: narrate(mode, trace, brain.steps.map((s) => s.action)),
      rawSteps: trace,
      intent: 'command',
    },
  ];
}

const GREETING: AssistantTurn = {
  id: 'greeting',
  role: 'assistant',
  text:
    `Hi, I am ${ASSISTANT_NAME}. Ask me a price, or tell me what to open.`,
};

export function useAssistant() {
  const router = useRouter();

  // Individually-selected setters: selecting the whole store would re-render
  // the dock on every unrelated workspace change (symbol ticks, panel moves).
  const setSelectedSymbol = useWorkspaceStore((s) => s.setSelectedSymbol);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const setCommandPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const setNotificationCenterOpen = useWorkspaceStore((s) => s.setNotificationCenterOpen);
  const setShortcutsHelpOpen = useWorkspaceStore((s) => s.setShortcutsHelpOpen);
  const restorePanel = useWorkspaceStore((s) => s.restorePanel);
  const closePanel = useWorkspaceStore((s) => s.closePanel);
  const applyLayout = useWorkspaceStore((s) => s.applyLayout);
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar);
  const addWorkspaceTab = useWorkspaceStore((s) => s.addWorkspaceTab);
  const setChartTimeframe = useWorkspaceStore((s) => s.setChartTimeframe);
  const replaceChartDrawings = useWorkspaceStore((s) => s.replaceChartDrawings);
  const replaceChartDrawingsBySource = useWorkspaceStore((s) => s.replaceChartDrawingsBySource);
  const clearChartDrawings = useWorkspaceStore((s) => s.clearChartDrawings);
  const setChartDrawings = useWorkspaceStore((s) => s.setChartDrawings);

  const [turns, setTurns] = useState<AssistantTurn[]>([GREETING]);
  const [personaName, setPersonaName] = useState<string>(ASSISTANT_NAME);

  useEffect(() => {
    const cached = readLocalPersonaName();
    if (cached) setPersonaName(cached);
    let active = true;
    void fetchPersona().then((p) => {
      if (!active) return;
      if (p?.name) setPersonaName(p.name);
      else if (p) setPersonaName(ASSISTANT_NAME);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void restoreTodayConversation(30).then((messages) => {
      if (!active || !messages?.length) return;
      // Do not overwrite if the user already started chatting before restore settled.
      if (turnsRef.current.length > 1 || turnsRef.current[0]?.id !== 'greeting') return;
      setTurns(
        messages.map((m) => ({
          id: m.id,
          role: m.role === 'user' ? 'user' : 'assistant',
          text: m.content,
          intent: (m.intent as AssistantIntent | undefined) ?? undefined,
          disclaimer: m.role === 'assistant' && m.intent === 'analysis',
        })),
      );
    });
    return () => {
      active = false;
    };
  }, []);

  // `confirmPlan` needs the turn it is resolving, but must not be rebuilt on
  // every transcript change — that would re-render the dock on each turn and
  // invalidate the callback the confirmation buttons are bound to.
  const turnsRef = useRef(turns);
  turnsRef.current = turns;

  /**
   * The only place an action becomes a side effect. Exhaustive over
   * `AssistantAction` — a new variant is a compile error here until it's
   * handled, which is the point: capabilities can't be added by accident, and
   * there is deliberately no order-placement branch.
   */
  const executeAction = useCallback(
    (action: AssistantAction) => {
      const answer = (text: string, steps: string[], more?: Partial<AssistantTurn>) =>
        setTurns((prev) => [...prev, { id: turnId(), role: 'assistant', intent: 'command', text, steps, ...more }]);
      /** The bars to draw on, or null after saying why there are none. */
      const drawable = () => {
        const { chartSeries, chartContext } = useWorkspaceStore.getState();
        if (chartContext?.surface === 'embed') {
          answer('This chart comes from TradingView, so I can’t draw on it. I can draw on the chart of any stock or index in Trade.', ['The chart is a TradingView window: nothing of ours can be placed on it']);
        } else if (chartContext && !chartContext.barCount) {
          answer('The chart is still loading its bars. Ask me again in a moment.', ['The chart is open, its bars are not there yet']);
        } else if (chartContext && !chartContext.drawable) {
          answer(`I can read ${chartContext.symbol}, but I can’t draw on this chart.`, ['The active chart does not take drawings']);
        } else if (!chartSeries?.candles.length) {
          answer("I don't have any chart data loaded yet — open a chart and ask me again.", ['No series published by the chart']);
        } else {
          return chartSeries;
        }
        return null;
      };
      /** What is on the chart before a request, so it can be undone as one step. */
      const remember = (seriesKey: string, changes = true) => {
        const { chartDrawings } = useWorkspaceStore.getState();
        const before = chartDrawings?.seriesKey === seriesKey ? chartDrawings.drawings : [];
        if (changes) rememberStep({ kind: 'drawings', seriesKey, before });
      };
      /** Nothing was drawn, and the answer says why: that is a finished step, not a failed one. */
      const foundNothing = (id: string) => { lastStudy = { id, drew: false }; };
      const has = (source: string) => !!useWorkspaceStore.getState().chartDrawings?.drawings.some((d) => d.source === source);
      lastStudy = null;
      switch (action.type) {
        case 'navigate':
          router.push(action.href);
          break;
        case 'selectSymbol':
          setSelectedSymbol(action.symbol);
          break;
        case 'openOverlay':
          if (action.overlay === 'commandPalette') setCommandPaletteOpen(true);
          else if (action.overlay === 'notifications') setNotificationCenterOpen(true);
          else setShortcutsHelpOpen(true);
          break;
        case 'setTheme':
          setTheme(action.theme);
          break;
        case 'showPanel':
          restorePanel(action.panel);
          break;
        case 'hidePanel':
          closePanel(action.panel);
          break;
        case 'applyLayout':
          applyLayout(action.layoutId);
          break;
        case 'toggleSidebar':
          toggleSidebar();
          break;
        case 'newWorkspaceTab':
          addWorkspaceTab();
          break;
        case 'quote':
          // The one asynchronous action. Deliberately fire-and-forget with its
          // own turn appended on settle, rather than making `send` async: the
          // user's message and the "Reading NIFTY…" acknowledgement must land
          // immediately, or the dock looks frozen while the request is in
          // flight.
          void (async () => {
            try {
              const quotes = await loadQuotes(action.symbols);
              const missing = action.symbols.filter(
                (s) => !quotes.some((q) => q.symbol.toUpperCase() === s.toUpperCase()),
              );
              setTurns((prev) => [
                ...prev,
                {
                  id: turnId(),
                  role: 'assistant',
                  intent: 'quote',
                  disclaimer: true,
                  text: quotes.length
                    ? formatQuotes(quotes, action.ask)
                    : `I couldn't find a quote for ${action.symbols.join(', ')}.`,
                  steps: [
                    `Read ${quotes.length} quote${quotes.length === 1 ? '' : 's'} from the ${
                      quotes[0]?.source === 'dhan' ? 'live feed' : 'simulated engine'
                    }`,
                    ...(missing.length ? [`No data for ${missing.join(', ')}`] : []),
                  ],
                },
              ]);
            } catch {
              // Say what actually went wrong. An empty dock or a fabricated
              // number would both be worse than admitting the fetch failed.
              setTurns((prev) => [
                ...prev,
                {
                  id: turnId(),
                  role: 'assistant',
                  intent: 'quote',
                  text: "I couldn't reach the market-data service just now, so I don't have a price to give you. I won't guess at one.",
                  steps: ['GET /market-data/quotes failed'],
                },
              ]);
            }
          })();
          break;
        case 'marketFlow':
          /**
           * The exchange's own institutional publications. Same fire-and-forget
           * shape as `quote` and for the same reason — the acknowledgement must
           * land before the fetch does.
           *
           * The `ask` is mapped to a fixed fetcher HERE, by a switch over a
           * three-value union. Nothing from the utterance reaches the network:
           * there is no URL to build and no dataset name to pass through, which
           * is what keeps an assistant that "reaches NSE" from being an
           * assistant that can make this server fetch anything.
           */
          void (async () => {
            try {
              const text =
                action.ask === 'breadth'
                  ? formatBreadth(await fetchBreadth())
                  : action.ask === 'positioning'
                    ? formatPositioning(await fetchParticipantOi())
                    : formatCashFlow(await fetchFiiDii());

              setTurns((prev) => [
                ...prev,
                {
                  id: turnId(),
                  role: 'assistant',
                  intent: 'quote',
                  disclaimer: true,
                  text,
                  steps: [`Read ${action.ask} from NSE via /nse`],
                },
              ]);
            } catch {
              setTurns((prev) => [
                ...prev,
                {
                  id: turnId(),
                  role: 'assistant',
                  intent: 'quote',
                  text: "I couldn't read NSE's published figures just now. That happens — it's a public exchange endpoint with no guarantee behind it, and I'd rather say so than give you a number I made up.",
                  steps: [`GET /nse (${action.ask}) failed`],
                },
              ]);
            }
          })();
          break;
        case 'chartFocus':
          /**
           * Open a chart ONLY if there isn't one.
           *
           * The bare `router.push('/trade')` this replaces ran
           * unconditionally, and the Trade route takes its instrument from
           * `?symbol=` — so a user reading BTCUSDT who asked for support and
           * resistance was moved to the default NIFTY chart, which on this
           * machine had no bars at all, and the drawing step then had nothing
           * to draw on. Every action in that plan did exactly what it said.
           *
           * Reading the store rather than the pathname because the question
           * is not "are we on the chart route" but "are there bars to measure",
           * and those are different for the whole second it takes a route to
           * mount and its candles to arrive.
           */
          if (!useWorkspaceStore.getState().chartSeries) router.push('/trade');
          break;
        case 'chartDetect': {
          /**
           * Detection runs HERE, not in the resolver, because this is the first
           * point that has the bars. `chartSeries` is whatever the visible
           * chart last published, so the zones are computed from exactly the
           * candles on screen rather than from a second fetch that could return
           * a different window.
           */
          const spec = DETECTORS[action.detector];
          // Say so rather than drawing nothing and reporting success — an
          // empty chart and a detector that found nothing look identical.
          const series = drawable();
          if (!series) break;
          const result = spec.run(series.candles, series.lastPrice);
          remember(series.seriesKey, result.drawings.length > 0);
          replaceChartDrawings(series.seriesKey, spec.tag, result.drawings);
          setTurns((prev) => [
            ...prev,
            {
              id: turnId(),
              role: 'assistant',
              intent: 'command',
              // Observation about structure, not a call — but it is a statement
              // about the market, so it carries the disclaimer.
              disclaimer: true,
              draws: true,
              text: result.summary,
              steps: result.steps,
            },
          ]);
          break;
        }
        case 'chartIndicator': {
          /**
           * Runs HERE for the same reason detection does: this is the first
           * point that has the bars. The settings are measured on exactly the
           * candles on screen, so what the user is told about the tolerance is
           * true of the chart they are looking at and not of a second window
           * fetched separately.
           */
          const series = drawable();
          if (!series) break;

          const outcome = INDICATORS[action.indicator].run(series.candles);
          remember(series.seriesKey, !isRefusal(outcome) || has(action.indicator));
          if (isRefusal(outcome)) {
            // A refusal IS the answer, not an error. "These bars cannot
            // support a level" is more useful than levels fitted to bars that
            // cannot support them.
            //
            // Any previous run of this indicator is cleared rather than left
            // alone. Saying "no level here" over the top of levels still
            // drawn from an older window is a contradiction the user has to
            // resolve, and they would be right to trust the picture.
            replaceChartDrawingsBySource(series.seriesKey, action.indicator, []);
            foundNothing(action.indicator);
            setTurns((prev) => [
              ...prev,
              {
                id: turnId(),
                role: 'assistant',
                intent: 'command',
                disclaimer: true,
                text: outcome.reason,
                steps: outcome.steps,
              },
            ]);
            break;
          }

          replaceChartDrawingsBySource(
            series.seriesKey,
            outcome.source,
            toIndicatorDrawings(outcome, series.candles),
          );
          setTurns((prev) => [
            ...prev,
            {
              id: turnId(),
              role: 'assistant',
              intent: 'command',
              // A statement about the market, so it carries the disclaimer —
              // the same rule detection follows.
              disclaimer: true,
              draws: true,
              text: summarizeIndicator(outcome, series.candles),
              steps: outcome.steps,
            },
          ]);
          break;
        }
        case 'chartStudy': {
          const series = drawable();
          if (!series) { foundNothing(action.study); break; }
          const { chartDrawings, chartContext } = useWorkspaceStore.getState();
          const drawings = chartDrawings?.seriesKey === series.seriesKey ? chartDrawings.drawings : [];
          const result = runStudy(action.study, { candles: series.candles, lastPrice: series.lastPrice, drawings, fresh: chartContext?.fresh ?? 'none', now: new Date() });
          lastStudy = { id: action.study, drew: result.drawings.length > 0 };
          remember(series.seriesKey, result.drawings.length > 0 || has(action.study));
          // Also when there is nothing: an older run must not stay under an answer that says no.
          replaceChartDrawingsBySource(series.seriesKey, action.study, result.drawings);
          answer(result.say, result.steps, { draws: lastStudy.drew, disclaimer: true });
          break;
        }
        case 'taraDrawings': {
          const { chartSeries, chartContext, chartDrawings } = useWorkspaceStore.getState();
          const key = chartSeries?.seriesKey ?? null;
          const ctrl = getVelaController(chartContext?.seriesKey);
          const here = chartDrawings && chartDrawings.seriesKey === key ? chartDrawings.drawings : [];
          if (!key) { answer('There is no chart open that I drew on.', ['No series published by the chart']); break; }
          if (action.op === 'clear') {
            const kept = here.filter((d) => d.tag === 'user');
            if (kept.length === here.length) { answer('I have nothing on this chart. Drawings you made yourself stay as they are.', ['None of my drawings here']); break; }
            remember(key);
            setChartDrawings(key, kept);
            answer('My drawings are gone. The ones you made yourself stay.', [`Removed ${here.length - kept.length} shapes`]);
            break;
          }
          if (action.op === 'keep') {
            const back = takeReplaced(key);
            const res = back && ctrl?.addIndicator(back.type, back.length);
            answer(back && res?.ok ? `${back.label} is back.` : 'There is no average to bring back.', [back ? `Added ${back.type} again` : 'None was taken away']);
            break;
          }
          const step = takeStep(key);
          if (!step) { answer('There is nothing of mine to take back on this chart.', ['No earlier request on this chart']); break; }
          if (step.kind === 'drawings') {
            setChartDrawings(key, step.before);
            const left = step.before.filter((d) => d.tag !== 'user').length;
            answer(left ? 'I took back the last drawing and left the earlier ones.' : 'I took it back. Nothing of mine is left on the chart.', ['Put back the drawings from before the last request']);
          } else {
            ctrl?.removeById(step.id);
            if (step.replaced) ctrl?.addIndicator(step.replaced.type, step.replaced.length);
            answer(`I took ${step.label} off${step.replaced ? ` and put ${step.replaced.label} back` : ''}.`, ['Removed the last indicator I added']);
          }
          break;
        }
        case 'chartClearDrawings':
          {
            const { chartDrawings } = useWorkspaceStore.getState();
            if (chartDrawings && action.tag !== 'user') remember(chartDrawings.seriesKey);
          }
          clearChartDrawings(action.tag);
          if (action.tag === 'user') {
            const key = useWorkspaceStore.getState().chartContext?.seriesKey;
            getVelaController(key)?.clearManualDrawings();
          }
          break;
        case 'velaIndicator': {
          const capturedKey = useWorkspaceStore.getState().chartContext?.seriesKey ?? null;
          const ctrl = getVelaController(capturedKey);
          const average = AVERAGE_TYPES.includes(action.indicator);
          const taken = average ? (ctrl?.averages() ?? []) : [];
          // "One more": the first usual length that is not there yet.
          const length = averageLength(action.length) ?? (action.more ? (USUAL_AVERAGES.find((n) => !taken.some((a) => a.length === n)) ?? 200) : undefined);
          const nameOf = (type: string, bars: number | null | undefined) => (bars ? `${velaIndicatorLabel(type)} ${bars}` : velaIndicatorLabel(type));
          const label = nameOf(action.indicator, length);
          if (action.op === 'add' && length) {
            const bars = useWorkspaceStore.getState().chartContext?.barCount ?? 0;
            if (ctrl && bars < length) {
              answer(`An average of ${length} bars needs ${length} bars. This chart has ${bars}. A shorter one fits, or a smaller candle time with more bars.`, [`${bars} bars on the chart, ${length} needed`]);
              foundNothing(action.indicator);
              break;
            }
          }
          if (!ctrl || !capturedKey) {
            setTurns((prev) => [
              ...prev,
              {
                id: turnId(),
                role: 'assistant',
                intent: 'command',
                text: `I need an open Trade chart before I can ${action.op === 'add' ? 'add' : 'remove'} ${label}.`,
                steps: ['No interactive Vela chart registered for the active chart'],
              },
            ]);
            break;
          }
          if (action.op === 'remove') {
            const res = ctrl.removeIndicator(action.indicator);
            setTurns((prev) => [
              ...prev,
              {
                id: turnId(),
                role: 'assistant',
                intent: 'command',
                text: res.removed > 0 ? `Removed ${label}.` : `${label} wasn't on the chart.`,
                steps: [`Removed ${res.removed} instance(s) of ${action.indicator}`],
              },
            ]);
            break;
          }
          // Verify against Vela's live catalog and ensure the same chart is
          // still active before mutating it (guards against symbol switches).
          void ctrl.availableIndicators().then((catalog) => {
            if (getVelaController(capturedKey) !== ctrl || ctrl.seriesKey !== capturedKey) return;
            const info = catalog.find((i) => i.type === action.indicator);
            if (!info) {
              setTurns((prev) => [
                ...prev,
                {
                  id: turnId(),
                  role: 'assistant',
                  intent: 'command',
                  text: `"${label}" is not a built-in indicator on this chart.`,
                  steps: [`Indicator "${action.indicator}" not found in Vela catalog`],
                },
              ]);
              return;
            }
            if (!info.supported) {
              setTurns((prev) => [
                ...prev,
                {
                  id: turnId(),
                  role: 'assistant',
                  intent: 'command',
                  text: `${info.title} isn't supported on this symbol's data feed.`,
                  steps: [`Indicator "${action.indicator}" unsupported on current symbol`],
                },
              ]);
              return;
            }
            // Three averages can be read. For a fourth, the oldest one makes room, and it is said.
            const now = average && length ? ctrl.averages() : [];
            const isNew = !now.some((a) => a.type === action.indicator && a.length === length);
            const oldest = isNew && now.length >= MOST_AVERAGES ? now[0] : undefined;
            const res = ctrl.addIndicator(action.indicator, length);
            if (res.ok && res.id) {
              const replaced = oldest && ctrl.removeById(oldest.id) ? { type: oldest.type, length: oldest.length ?? undefined, label: nameOf(oldest.type, oldest.length) } : undefined;
              rememberStep({ kind: 'indicator', seriesKey: capturedKey, id: res.id, label: length ? label : info.title, replaced });
              if (replaced) {
                answer(`Three averages are enough to read. I added ${label} and took away ${replaced.label}. Say “keep both” if you want it back.`, [`Added ${info.type}, removed the oldest average`]);
                return;
              }
            }
            setTurns((prev) => [
              ...prev,
              {
                id: turnId(),
                role: 'assistant',
                intent: 'command',
                text: res.ok
                  ? `${length ? label : info.title} is ${res.id ? 'now' : 'already'} on the chart.`
                  : `Couldn't add ${info.title}: ${res.error ?? 'unknown error'}.`,
                steps: [res.ok ? `Added ${info.type} via Vela controller` : `Failed to add ${info.type}`],
              },
            ]);
          });
          break;
        }
        case 'chartTimeframe':
          // Reaches the chart because the timeframe is store state now. While
          // it was `useState` inside ChartPanel there was nothing to call: the
          // action could be parsed, validated and traced, and still change
          // nothing on screen.
          setChartTimeframe(action.timeframe);
          break;
        case 'analyzeMarket': {
          /**
           * The canonical market read.
           *
           * ── NULLS ARE RESOLVED HERE, NOT GUESSED IN THE GRAMMAR ──────────
           *
           * The resolver is pure and cannot see the workspace, so "analyse the
           * current chart" arrives with both fields null. This is the first
           * point that knows which symbol is selected and which interval the
           * chart is on, so this is where they are filled — and where the
           * failure to fill them is reported rather than papered over with a
           * default. Defaulting to NIFTY/15m would answer a question about a
           * chart the user is not looking at, which is worse than not
           * answering.
           *
           * ── NO NUMBER IN THE REPLY COMES FROM THIS FILE ──────────────────
           *
           * `formatObservation` renders the API payload and nothing else. There
           * is deliberately no arithmetic here and no model in the path: if RSI
           * is 63.4 in the response, 63.4 is what the user is told, and if it is
           * null they are told why.
           */
          const state = useWorkspaceStore.getState();
          const activeTab = state.workspaceTabs.find((t) => t.id === state.activeTabId);
          const symbol = action.symbol ?? activeTab?.selectedSymbol ?? null;
          const timeframe = action.timeframe ?? activeTab?.chartTimeframe ?? DEFAULT_ANALYSIS_TIMEFRAME;

          if (!symbol) {
            setTurns((prev) => [
              ...prev,
              {
                id: turnId(),
                role: 'assistant',
                intent: 'analysis',
                text: "I don't know which market you mean — nothing is selected on this screen. Name the symbol (\"analyse NIFTY on 15m\") and I'll read it.",
                steps: ['No symbol in the request and none selected in the workspace'],
              },
            ]);
            break;
          }

          // Fire-and-forget with its own turn on settle, the same shape as
          // `quote` and for the same reason: the acknowledgement must land
          // before the fetch does or the dock looks frozen.
          void (async () => {
            try {
              const result = await fetchMarketAnalysis(symbol, timeframe, true);

              if (!result.ok || !result.observation) {
                // A coverage refusal is an ANSWER, not an error. It names the
                // data path the symbol actually belongs to, which is the whole
                // point: BTC is charted from Binance and the canonical engine
                // reads NSE/Dhan, so measuring one with the other would be a
                // fabrication dressed as analysis.
                setTurns((prev) => [
                  ...prev,
                  {
                    id: turnId(),
                    role: 'assistant',
                    intent: 'analysis',
                    disclaimer: true,
                    text: result.reason ?? `I have no canonical analysis path for ${symbol}.`,
                    steps: [
                      `Coverage → ${result.coverage?.kind ?? 'unknown'}`,
                      `Data source → ${result.coverage?.dataSource ?? 'unknown'}`,
                      'No measurements were fetched',
                    ],
                  },
                ]);
                return;
              }

              setTurns((prev) => [
                ...prev,
                {
                  id: turnId(),
                  role: 'assistant',
                  intent: 'analysis',
                  disclaimer: true,
                  text: formatObservation(result.observation!),
                  steps: observationSteps(result.observation!, result.coverage),
                },
              ]);
            } catch (err) {
              setTurns((prev) => [
                ...prev,
                {
                  id: turnId(),
                  role: 'assistant',
                  intent: 'analysis',
                  text: `I couldn't read ${symbol} just now — the analysis engine didn't answer. I won't estimate the numbers instead.${
                    err instanceof Error && err.message ? `\n\n_${err.message}_` : ''
                  }`,
                  steps: [`POST /market-analysis (${symbol} ${timeframe}) failed`],
                },
              ]);
            }
          })();
          break;
        }
      }
    },
    [
      router,
      setChartTimeframe,
      replaceChartDrawings,
      replaceChartDrawingsBySource,
      clearChartDrawings,
      setChartDrawings,
      setSelectedSymbol,
      setCommandPaletteOpen,
      setNotificationCenterOpen,
      setShortcutsHelpOpen,
      setTheme,
      restorePanel,
      closePanel,
      applyLayout,
      toggleSidebar,
      addWorkspaceTab,
    ],
  );

  const isChartStep = (a: AssistantAction) =>
    a.type === 'chartDetect' || a.type === 'chartIndicator' || a.type === 'chartStudy' || a.type === 'velaIndicator';

  const navigateChangesTarget = (href: string): boolean => {
    if (typeof window === 'undefined') return false;
    const [rawPath, rawQuery = ''] = href.split('?');
    const targetPath = (rawPath || '/').split('#')[0]!.replace(/\/+$/, '') || '/';
    const curPath = window.location.pathname.replace(/\/+$/, '') || '/';
    if (targetPath !== curPath) return true;
    const targetParams = new URLSearchParams(rawQuery);
    const curParams = new URLSearchParams(window.location.search);
    for (const key of ['symbol', 'strike', 'type', 'expiry']) {
      if (targetParams.has(key) && targetParams.get(key) !== curParams.get(key)) return true;
    }
    return false;
  };

  const chartMatchesTarget = (
    href: string | null,
    seriesKey: string,
    targetTimeframe: string | null,
  ): boolean => {
    const parts = seriesKey.split('|');
    if (targetTimeframe && parts[parts.length - 1] !== targetTimeframe) return false;
    if (!href) return true;

    const [, rawQuery = ''] = href.split('?');
    const p = new URLSearchParams(rawQuery);
    const sym = p.get('symbol');
    if (sym && parts[0]?.toUpperCase() !== sym.toUpperCase()) return false;

    const strike = p.get('strike');
    const type = p.get('type');
    const expiry = p.get('expiry');
    if (strike && type) {
      if (parts.length < 3) return false;
      const contractPart = parts[1] ?? '';
      if (!contractPart.startsWith(`${strike}-${type}-`)) return false;
      if (expiry) {
        const expectedLabel = resolveExpiry(expiry)?.label ?? expiry;
        if (contractPart !== `${strike}-${type}-${expectedLabel}`) return false;
      }
    } else if (parts.length !== 2) {
      // Underlying target must not match an option-contract series key.
      return false;
    }
    return true;
  };

  /**
   * Run every step, recording what each one did.
   *
   * When a plan changes the target chart (different route, symbol, strike,
   * type, expiry, or timeframe), chart-drawing/indicator steps are deferred
   * until the target chart publishes its real candles — bounded to 6s — instead
   * of running synchronously against the previous chart.
   */
  const runPlan = useCallback(
    (plan: MultiStepPlan) => {
      const navStep = plan.steps.find((s) => s.action.type === 'navigate');
      const tfStep = plan.steps.find((s) => s.action.type === 'chartTimeframe');
      const targetHref = navStep?.action.type === 'navigate' ? navStep.action.href : null;
      const targetTf = tfStep?.action.type === 'chartTimeframe' ? tfStep.action.timeframe : null;
      const currentTf = useWorkspaceStore.getState().chartContext?.timeframe ?? null;
      const tfChanged = targetTf !== null && targetTf !== currentTf;
      const navChanged = targetHref !== null && navigateChangesTarget(targetHref);
      const shouldDefer = (navChanged || tfChanged) && plan.steps.some((s) => isChartStep(s.action));

      const immediate = shouldDefer ? plan.steps.filter((s) => !isChartStep(s.action)) : plan.steps;
      const deferred = shouldDefer ? plan.steps.filter((s) => isChartStep(s.action)) : [];

      const done: PlanStep[] = immediate.map((s) => {
        try {
          executeAction(s.action);
          return { ...s, status: 'done' as const };
        } catch (e) {
          return {
            ...s,
            status: 'failed' as const,
            error: e instanceof Error ? e.message : 'failed',
          };
        }
      });

      const pendingDeferred: PlanStep[] = deferred.map((s) => ({ ...s, status: 'pending' as const }));
      const allSteps = [...done, ...pendingDeferred];
      const failed = done.filter((s) => s.status === 'failed');
      const trace = allSteps.map((s) =>
        s.status === 'pending'
          ? `· ${s.describe} (waiting for chart)`
          : traceLine(s.describe, s.status === 'failed' ? 'failed' : 'done', null, s.error),
      );

      return { done: allSteps, failed, trace, deferred, targetHref, targetTf };
    },
    [executeAction],
  );

  /**
   * Read the workspace back and rewrite the turn's trace with what is true.
   *
   * Scheduled rather than awaited so the reply lands instantly; the trace
   * settles after state updates (and waits longer when a `velaIndicator` add
   * is asynchronously probing Vela's live catalog).
   */
  const verifyPlan = useCallback(
    (turnIdToPatch: string, steps: PlanStep[], extraLines: string[] = []) => {
      if (typeof window === 'undefined') return;
      const hasAsyncVelaAdd = steps.some(
        (s) => s.action.type === 'velaIndicator' && s.action.op === 'add' && s.status !== 'failed',
      );
      const delayMs = hasAsyncVelaAdd ? 900 : VERIFY_SETTLE_MS;
      window.setTimeout(() => {
        const snap = workspaceSnapshot();
        const verified = steps.map((s) => {
          if (s.status === 'failed' || s.status === 'pending') return s;
          const v = verifyAction(s.action, snap);
          return v && !v.ok
            ? { ...s, status: 'failed' as const, error: v.detail }
            : s;
        });
        const newlyFailed = verified.filter(
          (s, i) => s.status === 'failed' && steps[i]?.status !== 'failed',
        );
        const trace = [
          ...verified.map((s) =>
            s.status === 'pending'
              ? `· ${s.describe} (waiting for chart)`
              : traceLine(
                  s.describe,
                  s.status === 'failed' ? 'failed' : 'done',
                  s.status === 'failed' ? null : verifyAction(s.action, snap),
                  s.error,
                ),
          ),
          ...extraLines,
        ];

        setTurns((prev) =>
          prev.map((t) => {
            if (t.id !== turnIdToPatch) return t;
            const nextText = newlyFailed.length
              ? `Verification failed: ${newlyFailed
                  .map((s) => `${s.describe} (${s.error ?? 'state did not update'})`)
                  .join('; ')}.`
              : t.text;
            return {
              ...t,
              text: nextText,
              rawSteps: trace,
              steps: t.steps?.length ? trace : t.steps,
              planSteps: t.planSteps ? verified : undefined,
            };
          }),
        );
      }, delayMs);
    },
    [],
  );

  const runDeferredAndVerify = useCallback(
    (
      turnIdToPatch: string,
      initialSteps: PlanStep[],
      deferred: PlanStep[],
      targetHref: string | null,
      targetTf: string | null,
      extraLines: string[] = [],
    ) => {
      if (typeof window === 'undefined') return;
      const started = Date.now();
      const TIMEOUT_MS = 6000;
      const POLL_MS = 150;
      const needsDrawable = deferred.some(
        (s) => s.action.type === 'chartDetect' || s.action.type === 'chartIndicator' || s.action.type === 'chartStudy',
      );
      const needsVela = deferred.some((s) => s.action.type === 'velaIndicator');

      const attempt = () => {
        const st = useWorkspaceStore.getState();
        const series = st.chartSeries;
        const ctx = st.chartContext;
        const ctrl = getVelaController(ctx?.seriesKey);
        const matches =
          !!series &&
          series.candles.length > 0 &&
          chartMatchesTarget(targetHref, series.seriesKey, targetTf) &&
          (!needsDrawable || !!ctx?.drawable) &&
          (!needsVela || (!!ctrl && chartMatchesTarget(targetHref, ctrl.seriesKey, targetTf)));

        if (!matches && Date.now() - started < TIMEOUT_MS) {
          window.setTimeout(attempt, POLL_MS);
          return;
        }

        const completedDeferred: PlanStep[] = deferred.map((s) => {
          if (!matches) {
            return { ...s, status: 'failed' as const, error: 'target chart did not load in time' };
          }
          try {
            executeAction(s.action);
            return { ...s, status: 'done' as const };
          } catch (e) {
            return {
              ...s,
              status: 'failed' as const,
              error: e instanceof Error ? e.message : 'failed',
            };
          }
        });

        const merged = initialSteps.map(
          (s) => completedDeferred.find((d) => d.id === s.id) ?? s,
        );
        verifyPlan(turnIdToPatch, merged, extraLines);
      };

      window.setTimeout(attempt, POLL_MS);
    },
    [executeAction, verifyPlan],
  );

  const send = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text) return;

      const mode = useWorkspaceStore.getState().assistantMode;
      const plan = planUtterance(text);

      /**
       * The fast path missed — only THEN do we spend a model round-trip
       * (AI-OPERATING-SYSTEM.md §3).
       *
       * ── WHICH REFUSALS MAY BE RECONSIDERED, AND WHICH MAY NOT ────────────
       *
       * Not all refusals are the same thing, and treating them as one category
       * was a bug. `domain-guard.ts` produces two kinds:
       *
       *  - HARD BOUNDARIES ('order-boundary', 'advice-boundary',
       *    'sentinel-boundary') — deliberate limits. These must never reach the
       *    brain. Asking a language model to reconsider a boundary hands the
       *    decision to the component least able to be held to it.
       *
       *  - 'out-of-domain' — a COMPREHENSION judgement made by regex: "I don't
       *    think this is about markets or this app." That is a guess, and it is
       *    exactly the guess an LLM is better at. Observed 2026-08-11: "I want
       *    to look back at how disciplined I was yesterday" — a request for a
       *    page that exists, in an app that has a discipline journal — was
       *    refused as off-topic, and because refusals were excluded wholesale
       *    the brain never got the chance to route it to /discipline.
       *
       * So out-of-domain falls through to the brain; the three real boundaries
       * do not. The brain has no order action in its vocabulary regardless, so
       * this widens comprehension without widening capability.
       */
      const isReconsiderable =
        // A plan that declared itself final is never re-asked. The brain's
        // failure mode on an explain-question is a plausible navigation
        // ("✓ Open Research") presented as an answer, and that must not be
        // allowed to overwrite a deliberate, honest "I can't source that yet".
        !plan.final &&
        ((plan.intent === 'analysis' && plan.steps.length === 0) ||
        (plan.intent === 'refusal' && plan.refusalReason === 'out-of-domain'));

      if (isReconsiderable) {
        /**
         * Show ONE answer, not two.
         *
         * The first cut appended the brain's reply after the fast path's, so
         * "I want to review how disciplined I was yesterday" rendered a refusal
         * ("that's outside what I cover") immediately followed by a success
         * ("Review discipline from yesterday · ✓ Open Discipline"). Both were
         * true of their own layer and the pair read as the app arguing with
         * itself.
         *
         * So the fast path's reply is withheld while the brain is consulted and
         * a placeholder stands in its place. The brain's answer REPLACES the
         * placeholder; if the brain is unreachable the placeholder becomes the
         * original reply, which is the honest fallback rather than a dead end.
         */
        const placeholderId = turnId();
        setTurns((prev) => [
          ...prev,
          { id: turnId(), role: 'user', text },
          { id: placeholderId, role: 'assistant', text: 'Working that out…', intent: 'command' },
        ]);

        const runChatFallback = async (fallbackText: string, fallbackSteps: string[]) => {
          let streamedAny = false;
          const result = await streamChatTurn(
            { text, pageContext: buildChatPageContext() },
            {
              onMeta: (meta) => {
                setTurns((prev) =>
                  prev.map((t) =>
                    t.id === placeholderId
                      ? {
                          ...t,
                          intent: (meta.intent as AssistantIntent) || 'analysis',
                          disclaimer: meta.disclaimer,
                          streaming: true,
                          text: '',
                        }
                      : t,
                  ),
                );
              },
              onToken: (_delta, accumulated) => {
                streamedAny = true;
                setTurns((prev) =>
                  prev.map((t) =>
                    t.id === placeholderId ? { ...t, text: accumulated, streaming: true } : t,
                  ),
                );
              },
            },
          );

          if (result.status === 'ok') {
            const done = result.done;
            const toolLines = (done.toolTraces ?? []).map(
              (t) => `${t.tool} · ${t.status} (${t.freshness})`,
            );
            const researchLine = done.research
              ? `Evidence: ${done.research.agreement}${
                  done.research.contradictions > 0
                    ? ` · ${done.research.contradictions} contradiction(s)`
                    : ''
                }${
                  done.research.missingSources > 0
                    ? ` · ${done.research.missingSources} source(s) unavailable`
                    : ''
                }`
              : null;
            const rawSteps = [
              `Answered via Tara chat (${done.specialist})`,
              ...(researchLine ? [researchLine] : []),
              ...toolLines,
            ];
            const steps = mode === 'silent' ? [] : rawSteps;
            setTurns((prev) =>
              prev.map((t) =>
                t.id === placeholderId
                  ? {
                      ...t,
                      text: done.reply || (streamedAny ? t.text : fallbackText),
                      intent: (done.intent as AssistantIntent) || 'analysis',
                      disclaimer: Boolean(done.disclaimer),
                      steps,
                      rawSteps,
                      streaming: false,
                    }
                  : t,
              ),
            );
            return;
          }

          if (result.status === 'quota-exhausted') {
            setTurns((prev) =>
              prev.map((t) =>
                t.id === placeholderId
                  ? {
                      ...t,
                      intent: 'analysis',
                      text: quotaExhaustedMessage(result.quota),
                      fault: 'quota',
                      steps: mode === 'silent' ? [] : ['Tara chat → daily AI allowance used (429)'],
                      rawSteps: ['Tara chat → daily AI allowance used (429)'],
                      streaming: false,
                    }
                  : t,
              ),
            );
            return;
          }

          if (result.status === 'rate-limited') {
            setTurns((prev) =>
              prev.map((t) =>
                t.id === placeholderId
                  ? {
                      ...t,
                      intent: 'analysis',
                      text: 'Too many requests in a short window — please wait a moment and try again.',
                      steps: mode === 'silent' ? [] : ['Tara chat → rate limited (429)'],
                      rawSteps: ['Tara chat → rate limited (429)'],
                      streaming: false,
                    }
                  : t,
              ),
            );
            return;
          }

          setTurns((prev) =>
            prev.map((t) =>
              t.id === placeholderId
                ? {
                    ...t,
                    intent: plan.intent,
                    refusalReason: plan.refusalReason,
                    disclaimer: plan.disclaimer,
                    // A refusal needs no server: it stands as it is.
                    ...(plan.intent === 'refusal'
                      ? { text: fallbackText }
                      : { text: 'I could not reach the server, so I have no answer. Your page still works.', fault: 'unreachable' as const }),
                    steps: mode === 'silent' ? [] : fallbackSteps,
                    rawSteps: fallbackSteps,
                    streaming: false,
                  }
                : t,
            ),
          );
        };

        // Educational and analytical questions go directly to POST /ai/chat so
        // the navigation planner can never substitute "✓ Open Research" for an
        // answer.
        if (shouldPreferChat(text, plan.intent)) {
          void runChatFallback(plan.reply, [
            'Tara chat → unavailable (using local fallback)',
          ]);
          return;
        }

        void askBrain(text, contextSnapshot()).then((brain) => {
          // If the navigation planner recognises this needs analysis or has no
          // concrete app steps (and no unsupported refusal), hand it to Tara's
          // conversational backend instead of rendering the old stub message.
          if (brain && (brain.needsAnalysis || (brain.steps.length === 0 && !brain.unsupported))) {
            void runChatFallback(plan.reply, [
              'Fast path → no match',
              'Tara chat → unavailable (using local fallback)',
            ]);
            return;
          }

          const replacement: AssistantTurn[] = brain
            ? brainTurns(brain, mode)
            : plan.intent === 'refusal'
              ? [
                  {
                    id: turnId(),
                    role: 'assistant',
                    text: plan.reply,
                    intent: plan.intent,
                    refusalReason: plan.refusalReason,
                    disclaimer: plan.disclaimer,
                  },
                ]
              : [
                  {
                    id: turnId(),
                    role: 'assistant',
                    intent: 'command',
                    fault: 'unreachable',
                    text: 'I could not reach the server, so I have no answer. I can still open screens, stocks and contracts when you name them.',
                    steps: mode === 'silent' ? [] : ['Fast path → no match', 'Conversation brain → unreachable'],
                    rawSteps: ['Fast path → no match', 'Conversation brain → unreachable'],
                  },
                ];

          setTurns((prev) =>
            prev.flatMap((t) => (t.id === placeholderId ? replacement : [t])),
          );

          if (!brain) return;
          if (brain.steps.length) {
            const risk = riskOf(brain.steps.map((s) => s.action));
            const brainPlan: MultiStepPlan = {
              goal: brain.goal || text,
              steps: brain.steps.map((s) => ({
                id: turnId(),
                describe: s.describe,
                action: s.action,
                status: 'pending' as const,
              })),
              risk: risk.tier,
              riskReason: risk.reason,
              intent: 'command',
              reply: brain.goal || text,
            };
            if (risk.tier === 'confirm') {
              setTurns((prev) => [
                ...prev,
                {
                  id: turnId(),
                  role: 'assistant',
                  text: risk.reason ?? 'This will change your workspace.',
                  intent: 'command',
                  pendingPlan: brainPlan,
                },
              ]);
              return;
            }
            const { done, trace, deferred, targetHref, targetTf } = runPlan(brainPlan);
            const droppedLines =
              brain.dropped > 0
                ? [`${brain.dropped} suggested action(s) were not permitted and were discarded`]
                : [];
            const fullTrace = [...trace, ...droppedLines];
            const brainReplyId = replacement[0]?.id;
            if (brainReplyId && done.length) {
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === brainReplyId
                    ? {
                        ...t,
                        rawSteps: fullTrace,
                        steps: narrate(mode, fullTrace, done.map((s) => s.action)),
                        planSteps: done.length > 1 ? done : undefined,
                      }
                    : t,
                ),
              );
              if (deferred.length) {
                runDeferredAndVerify(brainReplyId, done, deferred, targetHref, targetTf, droppedLines);
              } else {
                verifyPlan(brainReplyId, done, droppedLines);
              }
            }
          }
        });
        // The placeholder is the only reply for this utterance; falling through
        // would emit the fast path's answer underneath it and reintroduce the
        // double-reply this branch exists to prevent.
        return;
      }

      // Consequential plans stop here and wait. Nothing has run yet.
      if (plan.risk === 'confirm' && plan.steps.length) {
        setTurns((prev) => [
          ...prev,
          { id: turnId(), role: 'user', text },
          {
            id: turnId(),
            role: 'assistant',
            text: plan.riskReason ?? 'This will change your workspace.',
            intent: plan.intent,
            pendingPlan: plan,
          },
        ]);
        return;
      }

      // The question stands first. An action that answers at once adds its turn while the
      // plan runs, and would otherwise be read above the words that asked for it.
      const replyId = turnId();
      setTurns((prev) => [...prev, { id: turnId(), role: 'user', text }, { id: replyId, role: 'assistant', text: plan.reply, intent: plan.intent }]);
      const { done, failed, trace, deferred, targetHref, targetTf } = runPlan(plan);
      const rawSteps = plan.steps.length ? trace : plan.steps.map((s) => s.describe);

      setTurns((prev) => prev.map((t) => (t.id !== replyId ? t :
        {
          id: replyId,
          role: 'assistant',
          text:
            failed.length && done.length > failed.length
              ? `${plan.reply}\n\n${failed.length} of ${done.length} steps didn't complete.`
              : plan.reply,
          steps: narrate(mode, rawSteps, plan.steps.map((s) => s.action)),
          rawSteps,
          planSteps: done.length > 1 ? done : undefined,
          intent: plan.intent,
          refusalReason: plan.refusalReason,
          disclaimer: plan.disclaimer,
        })));

      // Read the workspace back and correct the trace to match it.
      if (deferred.length) {
        runDeferredAndVerify(replyId, done, deferred, targetHref, targetTf);
      } else if (done.length) {
        verifyPlan(replyId, done);
      }
    },
    [runPlan, verifyPlan, runDeferredAndVerify],
  );

  /** The user said yes to a confirmation. Runs the plan it was holding. */
  const confirmPlan = useCallback(
    (turnIdToResolve: string) => {
      const turn = turnsRef.current.find((t) => t.id === turnIdToResolve);
      const plan = turn?.pendingPlan;
      if (!plan) return;

      const mode = useWorkspaceStore.getState().assistantMode;
      const { done, trace, deferred, targetHref, targetTf } = runPlan(plan);

      const replyId = turnId();
      setTurns((prev) => [
        // Clear the pending flag so the prompt cannot be answered twice.
        ...prev.map((t) => (t.id === turnIdToResolve ? { ...t, pendingPlan: undefined } : t)),
        {
          id: replyId,
          role: 'assistant',
          text: 'Done.',
          steps: narrate(mode, trace, plan.steps.map((s) => s.action)),
          rawSteps: trace,
          planSteps: done.length > 1 ? done : undefined,
          intent: 'command',
        },
      ]);

      // A confirmed plan is the one most worth verifying: the user was asked
      // first precisely because it changes something they would have to rebuild.
      if (deferred.length) {
        runDeferredAndVerify(replyId, done, deferred, targetHref, targetTf);
      } else if (done.length) {
        verifyPlan(replyId, done);
      }
    },
    [runPlan, verifyPlan, runDeferredAndVerify],
  );

  /** The user said no. Nothing ran, and the transcript says so. */
  const cancelPlan = useCallback((turnIdToResolve: string) => {
    setTurns((prev) => [
      ...prev.map((t) => (t.id === turnIdToResolve ? { ...t, pendingPlan: undefined } : t)),
      {
        id: turnId(),
        role: 'assistant',
        text: "Cancelled — I haven't changed anything.",
        intent: 'command',
      },
    ]);
  }, []);

  const reset = useCallback(() => setTurns([GREETING]), []);

  return useMemo(
    () => ({ turns, personaName, send, reset, confirmPlan, cancelPlan }),
    [turns, personaName, send, reset, confirmPlan, cancelPlan],
  );
}
