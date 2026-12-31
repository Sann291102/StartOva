import { isDrawingKind } from './drawingTalk';
import { api } from '../api';
import { faultOf, type Fault } from './faults';
import type { AssistantAction } from './types';
import type { ChartTimeframe } from '../store/workspaceStore';
import { isStudyId } from '../charts/studies/catalogue';
import { averageLength } from '../charts/vela/chartControl';
import { FVG_MOST } from '../charts/fvg';
import { LEVELS_MOST } from '../charts/levels';
import { TARA_TOOLS } from '../charts/vela/chartTools';

/**
 * Layer 1 of the AI operating system, client half — the LLM fallback
 * (AI-OPERATING-SYSTEM.md §3).
 *
 * ── THE FAST PATH RUNS FIRST, ALWAYS ───────────────────────────────────────
 *
 * This module is reached only when `resolveUtterance` could not understand the
 * request. That ordering is the most important decision in the design and is
 * inherited from STARTOVA-ASSISTANT.md §2: "open the option chain" must never
 * cost a model round-trip. Navigation is the overwhelming majority of what
 * anyone says to this thing, and it stays instant, free and offline.
 *
 * ── AND EVERYTHING IT RETURNS IS RE-VALIDATED HERE ─────────────────────────
 *
 * `services/startova-ai` already validates the model's output against the same
 * closed vocabulary. This validates it again. That is not redundancy by
 * accident — a model is a text generator, "it reliably emits valid JSON" is an
 * observation about typical behaviour and not a security property, and the
 * network between here and there is one more place a payload can change. The
 * rule is that an action reaches `executeAction` only after passing a
 * hand-written check on BOTH sides.
 *
 * If this validator and the server's ever disagree, the stricter one is
 * correct and the other is the bug.
 */

export interface BrainPlan {
  goal: string;
  steps: { describe: string; action: AssistantAction }[];
  needsAnalysis: boolean;
  unsupported: string | null;
  /** Actions rejected by either validator. Surfaced in the trace, never hidden. */
  dropped: number;
}

/** Routes the client will navigate to. Kept in sync with the server's list. */
const KNOWN_ROUTES = new Set([
  '/dashboard',
  '/trade',
  '/markets',
  // Both still resolve: they are now redirects onto the Markets workspace's
  // crypto/forex venue tabs rather than pages of their own (see NAV_ALIASES).
  // Kept in the allowlist because "open crypto" is still a thing a user asks
  // for and it still lands on the crypto board.
  '/crypto',
  '/forex',
  '/news',
  '/portfolio',
  '/research',
  '/learning',
  '/sentinel',
  '/settings',
  '/profile',
  '/notifications',
  '/discipline',
]);

/**
 * The real `PanelKind` union. Accepting any string here was a hole with a
 * visible symptom: asked to review discipline, the model emitted
 * `showPanel: 'discipline'` — not a panel that exists — and the dock reported
 * "✓ Open the Discipline panel" while nothing on screen changed. An action that
 * validates but cannot do anything is worse than one that is rejected, because
 * the trace claims success. Same principle as the route allowlist: check the
 * payload, not just the discriminant.
 */
const PANELS = new Set([
  'watchlist',
  'chart',
  'blotter',
  'optionChain',
  'orderTicket',
  'depth',
  'sentinel',
  'news',
  'portfolio',
  'learning',
  'research',
]);

const OVERLAYS = new Set(['commandPalette', 'notifications', 'shortcuts']);
/** Mirrors `CHART_TIMEFRAMES` in workspaceStore. Asserted against it in
 *  `brain.test.ts` rather than trusted, because a timeframe that validates here
 *  but has no button in ChartPanel would store cleanly, render nothing, and let
 *  the trace report a success the user never sees. */
const TIMEFRAMES_SET = new Set(['1m', '5m', '15m', '1H', '1D', '1W']);
const THEMES = new Set(['light', 'dark', 'high-contrast']);
const ASKS = new Set(['price', 'range', 'volume']);
const DETECTORS_SET = new Set(['fvg']);
const INDICATORS_SET = new Set(['support-resistance']);
const DRAWING_TAGS_SET = new Set(['fvg', 'swing', 'trendline', 'order-block', 'liquidity', 'indicator', 'study', 'user']);
const VELA_INDICATOR_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const LAYOUT_IDS = new Set(['scalping', 'swing', 'options', 'learning', 'research', 'minimal']);
const SYMBOL_RE = /^[A-Z0-9&_-]{1,24}$/;

function str(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

/**
 * Narrow an untrusted object to `AssistantAction`, or null.
 *
 * Exhaustive by construction: an action type not listed here cannot be
 * executed, which is what makes "the assistant cannot place an order" hold even
 * if the model is prompted, jailbroken or replaced. There is no default branch
 * that lets something through.
 */
export function validateAction(raw: unknown): AssistantAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;

  switch (a.type) {
    case 'navigate': {
      if (!str(a.href)) return null;
      // Exact match on the path, query and fragment stripped. `startsWith`
      // would admit "/settings/../admin" and anything else shaped like a path.
      const path = a.href.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
      return KNOWN_ROUTES.has(path) ? { type: 'navigate', href: a.href } : null;
    }
    case 'selectSymbol':
      return str(a.symbol) && SYMBOL_RE.test(a.symbol)
        ? { type: 'selectSymbol', symbol: a.symbol.toUpperCase() }
        : null;
    case 'openOverlay':
      return str(a.overlay) && OVERLAYS.has(a.overlay)
        ? { type: 'openOverlay', overlay: a.overlay as 'commandPalette' | 'notifications' | 'shortcuts' }
        : null;
    case 'setTheme':
      return str(a.theme) && THEMES.has(a.theme)
        ? { type: 'setTheme', theme: a.theme as 'light' | 'dark' | 'high-contrast' }
        : null;
    case 'showPanel':
      return str(a.panel) && PANELS.has(a.panel) ? { type: 'showPanel', panel: a.panel as never } : null;
    case 'hidePanel':
      return str(a.panel) && PANELS.has(a.panel) ? { type: 'hidePanel', panel: a.panel as never } : null;
    case 'applyLayout':
      return str(a.layoutId) && LAYOUT_IDS.has(a.layoutId)
        ? { type: 'applyLayout', layoutId: a.layoutId }
        : null;
    case 'chartTimeframe':
      return str(a.timeframe) && TIMEFRAMES_SET.has(a.timeframe)
        ? { type: 'chartTimeframe', timeframe: a.timeframe as ChartTimeframe }
        : null;
    case 'chartFocus':
      return { type: 'chartFocus' };
    case 'chartDetect': {
      if (!str(a.detector) || !DETECTORS_SET.has(a.detector)) return null;
      if (a.request === undefined) return { type: 'chartDetect', detector: a.detector as 'fvg' };
      // The limit holds here too, whoever wrote the request.
      const r = (a.request ?? {}) as Record<string, unknown>;
      const { count, pick, exact } = r;
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > FVG_MOST || (pick !== 'major' && pick !== 'latest') || typeof exact !== 'boolean') return null;
      return { type: 'chartDetect', detector: a.detector as 'fvg', request: { count, pick, exact } };
    }
    case 'chartIndicator': {
      if (!str(a.indicator) || !INDICATORS_SET.has(a.indicator)) return null;
      const { op, side, scope, count } = a;
      // An op or side that is not known drops the action: guessing could draw what was to be removed.
      if (op !== undefined && op !== 'draw' && op !== 'remove' && op !== 'explain' && op !== 'again') return null;
      if (side !== undefined && side !== 'support' && side !== 'resistance') return null;
      return {
        type: 'chartIndicator',
        indicator: a.indicator as 'support-resistance',
        ...(op ? { op } : {}),
        ...(side ? { side } : {}),
        ...(scope === 'main' || scope === 'major' || scope === 'all' ? { scope } : {}),
        ...(typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= LEVELS_MOST ? { count } : {}),
      };
    }
    case 'chartStudy':
      if (a.op !== undefined && a.op !== 'remove') return null;
      return isStudyId(a.study) ? { type: 'chartStudy', study: a.study, ...(a.op ? { op: 'remove' as const } : {}) } : null;
    case 'setNarration':
      return a.mode === 'teaching' || a.mode === 'normal' || a.mode === 'silent' ? { type: 'setNarration', mode: a.mode } : null;
    case 'setMotion':
      return typeof a.on === 'boolean' ? { type: 'setMotion', on: a.on } : null;
    case 'taraDrawings':
      return a.op === 'clear' || a.op === 'undo' || a.op === 'list' ? { type: 'taraDrawings', op: a.op } : null;
    case 'drawingTalk':
      if (a.op !== 'why' && a.op !== 'gone' && a.op !== 'confirmed' && a.op !== 'outdated') return null;
      return { type: 'drawingTalk', op: a.op, ...(isDrawingKind(a.about) ? { about: a.about } : {}) };
    case 'chartClearDrawings':
      return str(a.tag) && DRAWING_TAGS_SET.has(a.tag)
        ? {
            type: 'chartClearDrawings',
            tag: a.tag as 'fvg' | 'swing' | 'trendline' | 'order-block' | 'liquidity' | 'indicator' | 'study' | 'user',
          }
        : null;
    case 'velaIndicator': {
      const id = str(a.indicator) ? a.indicator.trim().toLowerCase() : '';
      const op = a.op === 'add' || a.op === 'remove' ? a.op : null;
      if (!id || !VELA_INDICATOR_ID_RE.test(id) || !op || (id === 'all' && op === 'add')) return null;
      const length = averageLength(a.length);
      return { type: 'velaIndicator', indicator: id, op, ...(length ? { length } : {}) };
    }
    case 'chartTool': {
      const { tool, op, from } = a;
      if (op !== 'draw' && op !== 'remove') return null;
      if (!str(tool) || !(TARA_TOOLS.has(tool) || (op === 'remove' && tool === 'volume'))) return null;
      return { type: 'chartTool', tool, op, ...(from === 'screen' || from === 'day' || from === 'low' || from === 'high' ? { from } : {}) };
    }
    case 'chartFind':
      return str(a.words) && a.words.length <= 60 ? { type: 'chartFind', words: a.words } : null;
    case 'toggleSidebar':
      return { type: 'toggleSidebar' };
    case 'newWorkspaceTab':
      return { type: 'newWorkspaceTab' };
    case 'analyzeMarket': {
      /**
       * Admitted to the model's vocabulary, unlike `chartDetect`, because it
       * cannot fabricate anything: the action carries only a symbol and a
       * timeframe, and every number in the answer comes from the API response
       * that follows. The worst a bad plan can do is measure the wrong symbol,
       * which the reply names explicitly.
       *
       * Both fields are optional and are narrowed here rather than trusted —
       * the timeframe is bounded and the symbol is shape-checked, so neither
       * can become an arbitrary string on the wire.
       */
      const symbol =
        str(a.symbol) && SYMBOL_RE.test(a.symbol.toUpperCase()) ? a.symbol.toUpperCase() : null;
      // Exactly as `chartTimeframe` validates: the chart's own pill labels,
      // case-sensitive, and nothing the panel has no button for.
      const timeframe =
        str(a.timeframe) && TIMEFRAMES_SET.has(a.timeframe) ? (a.timeframe as ChartTimeframe) : null;
      return { type: 'analyzeMarket', symbol, timeframe };
    }
    case 'quote': {
      if (!Array.isArray(a.symbols)) return null;
      const symbols = a.symbols
        .filter(str)
        .map((s) => s.toUpperCase())
        .filter((s) => SYMBOL_RE.test(s))
        .slice(0, 5);
      if (!symbols.length) return null;
      return {
        type: 'quote',
        symbols,
        ask: (str(a.ask) && ASKS.has(a.ask) ? a.ask : 'price') as 'price' | 'range' | 'volume',
      };
    }
    default:
      return null;
  }
}

/** Narrow a whole server response, counting anything rejected. */
export function validateBrainPlan(raw: unknown): BrainPlan {
  const p = (raw ?? {}) as Record<string, unknown>;
  const steps: BrainPlan['steps'] = [];
  let dropped = typeof p.dropped === 'number' ? p.dropped : 0;

  if (Array.isArray(p.steps)) {
    for (const s of p.steps) {
      const step = (s ?? {}) as Record<string, unknown>;
      const action = validateAction(step.action);
      if (!action) {
        dropped++;
        continue;
      }
      steps.push({ describe: str(step.describe) ? step.describe : 'Run this step', action });
    }
  }

  return {
    goal: str(p.goal) ? p.goal : '',
    steps,
    needsAnalysis: p.needsAnalysis === true,
    unsupported: str(p.unsupported) ? p.unsupported : null,
    dropped,
  };
}

/** A plan, or the reason there is none. `says` is the server's own sentence, for a used-up day. */
export type BrainAnswer = { plan: BrainPlan; fault: null; says: '' } | { plan: null; fault: Fault; says: string };

/**
 * Ask the brain. A failure is never thrown: a missing API key must not surface as a broken
 * assistant. It comes back by its name, because "the server is gone" and "this part of the
 * server is not running" are different things to tell, and the second one leaves the talk
 * with `/ai/chat` open.
 */
export async function askBrain(utterance: string, context: Record<string, unknown>): Promise<BrainAnswer> {
  try {
    const res = await api('/assistant/interpret', {
      method: 'POST',
      body: JSON.stringify({ utterance, context }),
    });
    return { plan: validateBrainPlan(res), fault: null, says: '' };
  } catch (err) {
    return { plan: null, fault: faultOf(err), says: err instanceof Error ? err.message : '' };
  }
}
