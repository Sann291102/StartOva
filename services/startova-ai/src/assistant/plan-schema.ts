/**
 * The action vocabulary the conversation brain is allowed to emit, and the
 * validator that enforces it.
 *
 * ── WHY THIS EXISTS SERVER-SIDE AS WELL AS CLIENT-SIDE ─────────────────────
 *
 * `apps/web` re-validates every action it receives before executing it. This
 * validator is therefore not the only defence — it is the FIRST of two, and
 * both are deliberate. A model is a text generator: prompt it to emit JSON from
 * a closed vocabulary and it will, almost always. "Almost always" is not a
 * security property. The rule is that an action reaches `executeAction` only if
 * it independently satisfies a hand-written check on both sides of the network.
 *
 * ── WHAT IS NOT IN THE VOCABULARY ──────────────────────────────────────────
 *
 * There is no order action. Not a gated one, not an unimplemented one, not a
 * placeholder. `ARCHITECTURE.md` §1 and §4 make "no AI-initiated trades" a
 * structural property, and the way a structural property survives contact with
 * a plausible feature request is by there being nothing to switch on.
 *
 * If a future phase adds a chart action (AI-OPERATING-SYSTEM.md §6), it is
 * added here AND in `apps/web/src/lib/assistant/types.ts` AND in the client
 * validator. Three places on purpose: the friction is the feature.
 *
 * `chartTimeframe` was the first such action, added 2026-09-03, and it was
 * added in all three. Worth recording what the friction bought and what it did
 * not: it caught nothing, because the change was mechanical, and it will keep
 * catching nothing while the vocabulary grows one hand-written case at a time.
 * The friction is a real safety property for the ORDER boundary — there is no
 * order action to switch on, in three places — and a real ceiling on an
 * extensible study framework, where the plan is to keep both validators and
 * GENERATE them from one registry so the closed-union guarantee survives
 * without being retyped per capability.
 *
 * ── CHART & INDICATOR ACTIONS IN THE VOCABULARY ────────────────────────────
 *
 * `chartFocus`, `chartDetect` (`fvg`), `chartIndicator` (`support-resistance`),
 * `chartClearDrawings` (tag-scoped), and `velaIndicator` (kebab-case id,
 * verified against Vela's live registered catalog at execution) are admitted
 * because none of them can place an order, touch account state, or invent a
 * price — every value comes from the real candles or Vela's registered engine.
 */

/** Routes the brain may navigate to. Anything else is dropped. */
export const KNOWN_ROUTES = [
  '/dashboard',
  '/trade',
  '/markets',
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
] as const;

/** The real PanelKind union from apps/web's workspaceStore. Accepting any
 *  string let the model emit a panel that does not exist, which validates but
 *  cannot do anything — the trace then claims a success the user never sees. */
const PANELS = new Set([
  'watchlist', 'chart', 'blotter', 'optionChain', 'orderTicket',
  'depth', 'sentinel', 'news', 'portfolio', 'learning', 'research',
]);

const OVERLAYS = new Set(['commandPalette', 'notifications', 'shortcuts']);
const THEMES = new Set(['light', 'dark', 'high-contrast']);
const ASKS = new Set(['price', 'range', 'volume']);
/**
 * Mirrors `CHART_TIMEFRAMES` in `apps/web`'s workspaceStore.
 *
 * Same rule as PANELS above, for the same reason: accepting any string would
 * let the model emit a timeframe the chart has no button for, which validates
 * cleanly, is rejected silently by the store's own guard, and leaves the trace
 * claiming a success the user never sees.
 */
const TIMEFRAMES = new Set(['1m', '5m', '15m', '1H', '1D', '1W']);
const DETECTORS = new Set(['fvg']);
const INDICATORS = new Set(['support-resistance']);
const LEVEL_OPS = new Set<unknown>(['draw', 'remove', 'explain', 'again']);
const LEVEL_SCOPES = new Set<unknown>(['main', 'major', 'all']);
const NARRATION = new Set<unknown>(['teaching', 'normal', 'silent']);
const DRAWING_TAGS = new Set(['fvg', 'swing', 'trendline', 'order-block', 'liquidity', 'indicator', 'study', 'user']);
/** The same list as `STUDY_IDS` in `apps/web/src/lib/charts/studies/catalogue.ts`; a test there compares them. */
export const STUDY_IDS = [
  'replay', 'explain', 'breakdown', 'morning', 'trend-set', 'range-set', 'compare-moves', 'look-alike', 'my-trades',
  'rule-break', 'since-yesterday', 'regression', 'inverse-head-shoulders', 'head-shoulders', 'triple-top',
  'triple-bottom', 'double-top', 'double-bottom', 'pennant', 'flag', 'triangle', 'wedge', 'channel', 'cup',
  'rectangle', 'turn-shape', 'morning-star', 'evening-star', 'shooting-star', 'hammer', 'bullish-engulfing',
  'bearish-engulfing', 'engulfing', 'gravestone-doji', 'dragonfly-doji', 'doji', 'white-soldiers', 'black-crows',
  'harami', 'inside-bar', 'outside-bar', 'marubozu', 'tweezer-lows', 'this-candle', 'gap-filled', 'gaps-down',
  'swing-points', 'swing-highs', 'swing-lows', 'swing-range', 'swing-low', 'swing-high', 'previous-day', 'day-high', 'day-low', 'lesson', 'support-check',
  'resistance-check', 'nearest-support', 'nearest-resistance', 'average-cross', 'squeeze', 'rsi-high', 'macd-cross',
  'trend-strength', 'falling-line', 'rising-line', 'trend-line', 'fib-extension', 'fibonacci', 'round-numbers',
  'measure-fall', 'measure-rise', 'pitchfork', 'structure-change', 'bos', 'choch', 'structure', 'trading-range',
  'failed-retest', 'break-retest', 'false-breakout', 'breakout-volume', 'breakouts', 'daily-level', 'order-block', 'breaker',
  'demand', 'supply', 'liquidity', 'sweep', 'premium-discount', 'best-average', 'divergence-low', 'divergence-high',
  'divergence', 'volume-spike', 'vwap-high', 'vwap-low', 'profile-fall', 'profile-rise', 'profile-move', 'value-area', 'cpr', 'opening-range',
  'opening-gap-filled', 'opening-gap', 'day-parts', 'expiry', 'open-interest', 'news', 'circuit',
] as const;
const LAYOUT_IDS = new Set(['scalping', 'swing', 'options', 'learning', 'research', 'minimal']);
const VELA_INDICATOR_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

/** Hard ceiling on plan length, mirrored in the agent's guardrails. */
export const MAX_STEPS = 8;

export interface PlanStepDto {
  describe: string;
  action: Record<string, unknown>;
}

export interface PlanDto {
  goal: string;
  steps: PlanStepDto[];
  /** True when the request needs the analysis agents rather than navigation. */
  needsAnalysis: boolean;
  /** Set when the request cannot be served at all; plain language, shown as-is. */
  unsupported: string | null;
  /** Actions the model emitted that failed validation. Surfaced, never hidden. */
  dropped: number;
}

function isStr(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

/**
 * Validate one action. Returns the action (narrowed to a plain object) or null.
 *
 * Every branch checks the payload, not just the discriminant — a `navigate`
 * whose href is `https://evil.example` or `/../admin` is exactly as invalid as
 * an unknown type, and rejecting only unknown types would be security theatre.
 */
export function validateAction(a: unknown): Record<string, unknown> | null {
  if (!a || typeof a !== 'object') return null;
  const act = a as Record<string, unknown>;

  switch (act.type) {
    case 'navigate': {
      if (!isStr(act.href)) return null;
      // Exact match against the allowlist. Not `startsWith`: that would admit
      // "/settings/../admin" and any open-redirect shaped like a path.
      const href = act.href.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
      if (!(KNOWN_ROUTES as readonly string[]).includes(href)) return null;
      return { type: 'navigate', href: act.href };
    }
    case 'selectSymbol':
      if (!isStr(act.symbol)) return null;
      // Symbols are uppercase alphanumerics; anything else is not a ticker.
      if (!/^[A-Z0-9&_-]{1,24}$/i.test(act.symbol)) return null;
      return { type: 'selectSymbol', symbol: act.symbol.toUpperCase() };
    case 'openOverlay':
      if (!isStr(act.overlay) || !OVERLAYS.has(act.overlay)) return null;
      return { type: 'openOverlay', overlay: act.overlay };
    case 'setTheme':
      if (!isStr(act.theme) || !THEMES.has(act.theme)) return null;
      return { type: 'setTheme', theme: act.theme };
    case 'showPanel':
    case 'hidePanel':
      if (!isStr(act.panel) || !PANELS.has(act.panel)) return null;
      return { type: act.type, panel: act.panel };
    case 'applyLayout':
      if (!isStr(act.layoutId) || !LAYOUT_IDS.has(act.layoutId)) return null;
      return { type: 'applyLayout', layoutId: act.layoutId };
    case 'chartTimeframe':
      if (!isStr(act.timeframe) || !TIMEFRAMES.has(act.timeframe)) return null;
      return { type: 'chartTimeframe', timeframe: act.timeframe };
    case 'chartFocus':
      return { type: 'chartFocus' };
    case 'chartDetect':
      if (!isStr(act.detector) || !DETECTORS.has(act.detector)) return null;
      return { type: 'chartDetect', detector: act.detector };
    case 'chartIndicator':
      if (!isStr(act.indicator) || !INDICATORS.has(act.indicator)) return null;
      // An op or side that is not known drops the action: guessing could draw what was to be removed.
      if (act.op !== undefined && !LEVEL_OPS.has(act.op)) return null;
      if (act.side !== undefined && act.side !== 'support' && act.side !== 'resistance') return null;
      return {
        type: 'chartIndicator',
        indicator: act.indicator,
        ...(act.op ? { op: act.op } : {}),
        ...(act.side ? { side: act.side } : {}),
        ...(LEVEL_SCOPES.has(act.scope) ? { scope: act.scope } : {}),
        ...(typeof act.count === 'number' && Number.isInteger(act.count) && act.count >= 1 && act.count <= 4 ? { count: act.count } : {}),
      };
    case 'chartStudy':
      // What to look for, never where: the browser finds every price on the chart itself.
      if (!(STUDY_IDS as readonly unknown[]).includes(act.study)) return null;
      if (act.op !== undefined && act.op !== 'remove') return null;
      return { type: 'chartStudy', study: act.study, ...(act.op ? { op: act.op } : {}) };
    case 'setNarration':
      if (!NARRATION.has(act.mode)) return null;
      return { type: 'setNarration', mode: act.mode };
    case 'setMotion':
      return typeof act.on === 'boolean' ? { type: 'setMotion', on: act.on } : null;
    case 'taraDrawings':
      if (act.op !== 'clear' && act.op !== 'undo' && act.op !== 'list') return null;
      return { type: 'taraDrawings', op: act.op };
    case 'drawingTalk':
      // `about` names a kind of drawing; the browser checks it against its own list.
      if (act.op !== 'why' && act.op !== 'gone' && act.op !== 'confirmed' && act.op !== 'outdated') return null;
      return { type: 'drawingTalk', op: act.op, ...(isStr(act.about) && /^[a-z-]{2,20}$/.test(act.about) ? { about: act.about } : {}) };
    case 'chartClearDrawings':
      if (!isStr(act.tag) || !DRAWING_TAGS.has(act.tag)) return null;
      return { type: 'chartClearDrawings', tag: act.tag };
    case 'velaIndicator': {
      const id = isStr(act.indicator) ? act.indicator.trim().toLowerCase() : '';
      const op = act.op === 'add' || act.op === 'remove' ? act.op : null;
      if (!id || !VELA_INDICATOR_ID_RE.test(id) || !op || (id === 'all' && op === 'add')) return null;
      const length = typeof act.length === 'number' && Number.isInteger(act.length) && act.length >= 2 && act.length <= 500 ? act.length : null;
      return { type: 'velaIndicator', indicator: id, op, ...(length ? { length } : {}) };
    }
    case 'toggleSidebar':
      return { type: 'toggleSidebar' };
    case 'newWorkspaceTab':
      return { type: 'newWorkspaceTab' };
    case 'analyzeMarket': {
      /**
       * Canonical market MEASUREMENTS for one symbol on one timeframe.
       *
       * Safe to admit to the model's vocabulary because it carries no numbers:
       * `services/api` fetches the measurements from Sentinel's projection of
       * the canonical `MarketSnapshot`, and `apps/web` renders that payload
       * verbatim. The model chooses WHAT to measure and never WHAT IT READS.
       *
       * Both fields are optional — a null means "resolve it from the chart the
       * user is looking at", which only the client can do. Neither is trusted:
       * the symbol is shape-checked and the timeframe must be one of the
       * chart's own pill labels, so nothing arbitrary reaches the wire.
       */
      const symbol =
        isStr(act.symbol) && /^[A-Z0-9&_-]{1,24}$/i.test(act.symbol)
          ? act.symbol.toUpperCase()
          : null;
      // The same set `chartTimeframe` checks against, case-sensitive: one
      // definition of "a timeframe the chart has", not two that can drift.
      const timeframe = isStr(act.timeframe) && TIMEFRAMES.has(act.timeframe) ? act.timeframe : null;
      return { type: 'analyzeMarket', symbol, timeframe };
    }
    case 'quote': {
      if (!Array.isArray(act.symbols)) return null;
      const symbols = act.symbols
        .filter(isStr)
        .map((s) => s.toUpperCase())
        .filter((s) => /^[A-Z0-9&_-]{1,24}$/.test(s))
        .slice(0, 5);
      if (!symbols.length) return null;
      const ask = isStr(act.ask) && ASKS.has(act.ask) ? act.ask : 'price';
      return { type: 'quote', symbols, ask };
    }
    default:
      // Unknown type — including anything order-shaped. Dropped, and counted.
      return null;
  }
}

/**
 * Parse and validate the model's reply.
 *
 * Tolerant about the envelope (models wrap JSON in prose or fences no matter
 * how firmly told not to), strict about the contents. Tolerating a fence is a
 * usability choice; tolerating an unrecognised action would be a security one.
 */
export function parsePlan(raw: string): PlanDto {
  const empty: PlanDto = {
    goal: '',
    steps: [],
    needsAnalysis: false,
    unsupported: "I couldn't turn that into something I can do.",
    dropped: 0,
  };

  const json = extractJson(raw);
  if (!json) return empty;

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return empty;
  }
  if (!parsed || typeof parsed !== 'object') return empty;
  const p = parsed as Record<string, unknown>;

  const steps: PlanStepDto[] = [];
  let dropped = 0;

  if (Array.isArray(p.steps)) {
    for (const s of p.steps) {
      if (steps.length >= MAX_STEPS) {
        dropped++;
        continue;
      }
      if (!s || typeof s !== 'object') {
        dropped++;
        continue;
      }
      const step = s as Record<string, unknown>;
      const action = validateAction(step.action);
      if (!action) {
        dropped++;
        continue;
      }
      steps.push({
        describe: isStr(step.describe) ? step.describe : 'Run this step',
        action,
      });
    }
  }

  return {
    goal: isStr(p.goal) ? p.goal : '',
    steps,
    needsAnalysis: p.needsAnalysis === true,
    unsupported: isStr(p.unsupported) ? p.unsupported : null,
    dropped,
  };
}

/** Pull the first balanced JSON object out of a reply that may be wrapped. */
function extractJson(raw: string): string | null {
  const text = raw.replace(/```(?:json)?/gi, '').trim();
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}
