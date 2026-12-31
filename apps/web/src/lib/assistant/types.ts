import type { ChartTimeframe, PanelKind, ThemeName } from '../store/workspaceStore';
import type { DrawingTag } from '../charts/drawings';
import type { DetectorId } from '../charts/detectors';
import type { FvgRequest } from '../charts/fvg';
import type { StudyId } from '../charts/studies/catalogue';
import type { DrawingKind, DrawingWish } from './drawingTalk';
import type { LevelWish } from './levelRequest';
import type { NarrationMode } from './narration';
import type { IndicatorId } from '@startova/indicators';
import type { QuoteAsk } from './quotes';
import type { FlowAsk } from './flows';

/**
 * StartOva AI assistant — control-layer types (Phase 1).
 *
 * Implements the Navigation-intent half of `docs/product-architecture/
 * STARTOVA-ASSISTANT.md` §2/§3/§5: the assistant resolves an utterance to
 * concrete app actions and executes them, rather than answering with prose.
 * The product reference is Perplexity's Comet — the agent takes control of
 * the surface on command and shows what it did.
 *
 * Everything in this module is DETERMINISTIC — no LLM call, no network. That
 * is deliberate (STARTOVA-ASSISTANT.md §2: "Resolved to a route/action without
 * invoking an LLM analysis agent at all… navigation shouldn't cost a full
 * agent round-trip"), and it means the control layer is fully testable and
 * works with no API key configured.
 *
 * Hard boundaries preserved from ARCHITECTURE.md §3/§4 and STARTOVA-AI.md §4:
 * no action here places, modifies, or cancels an order; the widest
 * order-related capability is opening the order-entry surface, which the user
 * must then drive themselves.
 */

// ---------------------------------------------------------------------------
// Actions — the assistant's capability surface
// ---------------------------------------------------------------------------

/**
 * The complete set of things the assistant can DO. Adding a capability means
 * adding a variant here and a case in `executeAction` (useAssistantController)
 * — there is no escape hatch that lets a command run arbitrary code, and
 * deliberately no `placeOrder`/`modifyOrder`/`cancelOrder` variant.
 */
/** Where a placed tool begins: what is on screen, the last day, or the lowest or highest bar on screen. */
export type ToolFrom = 'screen' | 'day' | 'low' | 'high';

export type AssistantAction =
  | { type: 'navigate'; href: string }
  /**
   * Read back live quotes for these symbols. The ONLY action that performs
   * I/O, and the only one whose result becomes a new assistant turn rather
   * than a change to the workspace — see `useAssistant`. It is read-only by
   * construction: `GET /market-data/quotes` has no write side.
   */
  | { type: 'quote'; symbols: string[]; ask: QuoteAsk }
  /**
   * Read back the exchange's institutional publications — FII/DII cash flow,
   * advance/decline breadth, participant-wise derivatives OI.
   *
   * The second action that performs I/O, and read-only for the same structural
   * reason: it names one of three fixed asks, and the executor maps that to a
   * fixed `/nse/*` route. There is deliberately no URL, path or dataset-name
   * field here — if there were, the model's output would be choosing what this
   * server fetches. See `flows.ts` and `services/api/src/nse/nse-datasets.ts`.
   */
  | { type: 'marketFlow'; ask: FlowAsk }
  | { type: 'selectSymbol'; symbol: string }
  | { type: 'openOverlay'; overlay: 'commandPalette' | 'notifications' | 'shortcuts' }
  | { type: 'setTheme'; theme: ThemeName }
  | { type: 'showPanel'; panel: PanelKind }
  | { type: 'hidePanel'; panel: PanelKind }
  | { type: 'applyLayout'; layoutId: string }
  | { type: 'toggleSidebar' }
  | { type: 'newWorkspaceTab' }
  /**
   * Run a deterministic chart detector and replace its tag's drawings.
   *
   * Deliberately NOT a `chartDraw` carrying coordinates: this resolver is pure
   * and has no candles, so it cannot compute a zone's price bounds. It names
   * the detector to run; the executor, which does have the series, runs it.
   * Asking the grammar to emit coordinates would mean inventing them.
   *
   * `request` says how many and which; without it the detector's own default holds.
   */
  | { type: 'chartDetect'; detector: DetectorId; request?: FvgRequest }
  /**
   * A drawing tool of the chart library. `draw` places it where that can be measured, and
   * otherwise puts it in the person's hand. `still` answers "I still see it" after a removal.
   */
  | { type: 'chartTool'; tool: string; op: 'draw' | 'remove' | 'still'; from?: ToolFrom }
  /** Look through the indicators and tools of the chart. Changes nothing. */
  | { type: 'chartFind'; words: string }
  /**
   * Put a chart on screen WITHOUT choosing which instrument goes on it.
   *
   * Replaces the `{ type: 'navigate', href: '/trade' }` that used to open
   * every drawing plan, and which was destructive in a way nothing reported.
   * The Trade route reads its instrument from `?symbol=`, so pushing the bare
   * path resets the workspace to its default: asking for support and
   * resistance while reading BTCUSDT navigated to an empty NIFTY chart and
   * then drew nothing on it.
   *
   * Observed in a browser on 2026-12-06, on real Binance bars — not by any
   * test, because the tests assert the ACTIONS a sentence plans and this is a
   * fact about where the user ends up. A plan can be correct action by action
   * and still throw away the thing the user was looking at.
   *
   * So this action carries no href, and the decision belongs to the executor,
   * which is the only layer that knows whether a chart is already there. When
   * one is, it does nothing at all — the instrument on screen is the user's
   * choice and no drawing command is a reason to overrule it.
   */
  | { type: 'chartFocus' }
  /**
   * Draw an indicator from the catalogue.
   *
   * Names the entry and nothing else — no period, no tolerance, no
   * coordinates. The settings are the hard part and they are MEASURED, on
   * the bars that are actually loaded, by the catalogue entry itself; a
   * number arriving here from a sentence would be a number nobody measured
   * and the entry would have to take it on trust.
   *
   * `IndicatorId` is a closed union, so this action cannot express an
   * indicator that does not exist. That is deliberate: it is the same
   * absence-is-the-enforcement posture as `safety.ts`'s missing order tier.
   *
   * `op` is what to do with the levels (`draw` when it is missing), `side` which of the two
   * (both when missing), `scope` and `count` how many. None of them is a price.
   */
  | ({ type: 'chartIndicator'; indicator: IndicatorId } & Partial<LevelWish>)
  /**
   * Look for one thing on the chart in front of the person and draw it, or say why there
   * is nothing to draw. Like `chartIndicator`, it names what to look for and nothing else:
   * the finder (`lib/charts/studies/run.ts`) gets every price and bar from the chart.
   */
  | { type: 'chartStudy'; study: StudyId; /** Take its drawing off instead. */ op?: 'remove' }
  /**
   * Tara's own drawings as a whole: take them all away, take back the last request, or
   * bring back the average she took away. Never what the person drew (tag `user`).
   * `list` changes nothing: it says what is on the chart.
   */
  | { type: 'taraDrawings'; op: 'clear' | 'undo' | 'keep' | 'list' }
  /**
   * A question about her drawings, answered from the record that was written when they were
   * made: why one is there, why one went. `confirmed` and `outdated` take off what does not count.
   */
  | { type: 'drawingTalk'; op: DrawingWish['op']; about?: DrawingKind }
  /**
   * The setup of a trade an agent has already made, on the chart of that trade. It names
   * nothing: the open Trade page holds the trade and draws it, and the server decides which
   * prices this account sees. She has no way to draw a position nobody took, and a model
   * cannot ask for this one (it is not in `validateAction`).
   */
  | { type: 'agentSetup'; op: 'draw' | 'remove' }
  /** How much she explains: teaching, normal or silent. The same setting as in her panel. */
  | { type: 'setNarration'; mode: NarrationMode }
  /** Draw with the moving star, or all at once. The same switch as in her panel. */
  | { type: 'setMotion'; on: boolean }
  /** Erase one producer's drawings. Tag-scoped — there is no "clear the chart". */
  | { type: 'chartClearDrawings'; tag: DrawingTag }
  /**
   * Add or remove one of Vela's built-in Apache-2.0 native indicators on the
   * active chart (`IndicatorPickerBar` / `VelaChartView` controller).
   * Validated against `VELA_INDICATOR_ID_RE` on both sides and verified
   * against Vela's live `availableNativeIndicators()` catalog at execution.
   */
  | {
      type: 'velaIndicator';
      indicator: string;
      op: 'add' | 'remove';
      /** For an average only: how many bars. Without it the chart's own setting is used. */
      length?: number;
      /** "One more average": another length than the ones on the chart. */
      more?: boolean;
      /** For an envelope only: how far its lines stand from the average. */
      percent?: number;
    }
  /**
   * Set the chart's timeframe.
   *
   * The first genuine chart-CONTROL action, as opposed to the detection
   * actions above which only annotate. It became expressible when the
   * timeframe moved out of `ChartPanel`'s `useState` and into the workspace
   * store: an action can only address state something other than the owning
   * component can reach.
   *
   * The payload is a `ChartTimeframe`, not a string, so a value the panel has
   * no button for is a compile error here and a rejected write in the store —
   * two checks, because this action's payload can originate outside this
   * codebase.
   */
  | { type: 'chartTimeframe'; timeframe: ChartTimeframe }
  /**
   * Read the canonical market MEASUREMENTS for a symbol on a timeframe.
   *
   * ── WHY BOTH FIELDS ARE NULLABLE ─────────────────────────────────────────
   *
   * "Analyse the current chart" names neither. The resolver is pure — it has no
   * store and no chart — so it emits nulls and the executor fills them from the
   * live workspace (`selectedSymbol`, `chartTimeframe`). Having the grammar
   * guess a symbol would be inventing one; having it read the store would make
   * the command grammar untestable without mounting React.
   *
   * ── WHY THIS IS AN ACTION AND NOT PROSE ──────────────────────────────────
   *
   * The whole point is that the numbers do not come from a language model.
   * This action carries only WHAT to measure; `services/api` → `services/sentinel`
   * produce the measurements from the same `MarketSnapshot` the autonomous
   * paper agents decide on, and `analysis.ts` renders that payload verbatim.
   * There is no branch anywhere in this file's execution path where a model
   * supplies a price, a level or an indicator value.
   *
   * It is read-only by construction and reaches no premium reasoning: the route
   * it calls returns measurements only, and both sides of the hop filter
   * Sentinel's verdict fields.
   *
   * The timeframe is a `ChartTimeframe`, for the same reason `chartTimeframe`'s
   * is: a value the chart has no button for is a compile error, not a string
   * that reaches the engine and comes back as "not a timeframe I read".
   */
  | { type: 'analyzeMarket'; symbol: string | null; timeframe: ChartTimeframe | null };

// ---------------------------------------------------------------------------
// Intents
// ---------------------------------------------------------------------------

/**
 * - `command`  — resolved to actions, executed immediately (this phase).
 * - `analysis` — a market/app question needing the reasoning agents; parked
 *                until Phase 2 rather than answered with an invented reply.
 * - `refusal`  — outside the assistant's remit (see domain-guard.ts).
 */
export type AssistantIntent = 'command' | 'quote' | 'analysis' | 'refusal';

/** Why a refusal happened — drives which copy the dock renders. */
export type RefusalReason =
  /** Not about this application or about markets at all. */
  | 'out-of-domain'
  /** Sentinel's own reasoning is the premium product; the assistant doesn't narrate it. */
  | 'sentinel-boundary'
  /** Asked for a trade decision / entry / target / "should I buy". */
  | 'advice-boundary'
  /** Asked the assistant to place or cancel an order. */
  | 'order-boundary'
  /** Asked for the account of somebody else, or for the agents' own paper book. */
  | 'private-book';

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

/** A resolved utterance: what to say, what to do, and what to show as a trace. */
export interface AssistantPlan {
  intent: AssistantIntent;
  /** The assistant's message. Plain text — the dock renders it as-is. */
  reply: string;
  /** Executed in order. Empty for analysis/refusal plans. */
  actions: AssistantAction[];
  /**
   * Comet-style visible trace ("Resolved NIFTY 24300 CE · 21 Jul 2026",
   * "Opened /trade"). The point is that the user can see what the agent did
   * to their workspace, not just that something changed.
   */
  steps: string[];
  refusalReason?: RefusalReason;
  /** Analysis intents carry the observation-only disclaimer; commands don't
   *  (STARTOVA-ASSISTANT.md §7 — a navigation ack is not an analytical claim). */
  disclaimer?: boolean;
  /**
   * This answer is settled — do NOT send the utterance to the conversation
   * brain for a second opinion.
   *
   * Needed because the brain's failure mode on an explain-question is to
   * produce a plausible-looking navigation ("✓ Open Research") and call it an
   * answer. A deliberate, honest "I can't source that yet" must not be
   * overwritten by one. Set only where the deterministic layer knows the
   * answer is complete, never as a general opt-out.
   */
  final?: boolean;
}

/** Convenience constructors — keep plan shapes consistent across resolvers. */
export function commandPlan(
  reply: string,
  actions: AssistantAction[],
  steps: string[] = [],
): AssistantPlan {
  return { intent: 'command', reply, actions, steps };
}

export function refusalPlan(reply: string, refusalReason: RefusalReason): AssistantPlan {
  return { intent: 'refusal', reply, actions: [], steps: [], refusalReason };
}

export function analysisPlan(
  reply: string,
  steps: string[] = [],
  final = false,
): AssistantPlan {
  return { intent: 'analysis', reply, actions: [], steps, disclaimer: true, final };
}

/**
 * A quote lookup. Carries the disclaimer even though a last price is a fact
 * rather than an opinion — `STARTOVA-AI.md` §4 attaches it to every response that
 * touches trading data, and a number is exactly the kind of response someone
 * might act on.
 */
export function quotePlan(
  reply: string,
  actions: AssistantAction[],
  steps: string[] = [],
): AssistantPlan {
  return { intent: 'quote', reply, actions, steps, disclaimer: true };
}
