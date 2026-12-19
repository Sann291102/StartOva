import { matchDestination } from './destinations';
import type { ChartTimeframe, PanelKind, ThemeName } from '../store/workspaceStore';
import { commandPlan, type AssistantAction, type AssistantPlan } from './types';
import { EXPLAIN_RE as CONCEPT_EXPLAIN_RE } from './concepts';
import { contractHref, findSymbol, parseContract } from './instruments';
import { cannotDrawReply, undrawableIn } from './undrawable';

/**
 * The command grammar — TRADEW-ASSISTANT.md §3/§5.
 *
 * §5 is the governing requirement: the assistant can open "every feature
 * available to the current user", so the nav grammar is DERIVED from
 * `NAV_ITEMS` rather than hand-listed. Adding a page to the sidebar makes it
 * commandable automatically, exactly as it already makes it searchable in the
 * command palette (lib/search/providers.ts).
 *
 * Everything resolves without an LLM call.
 */

/** Verbs that mean "take me there" / "do this". */
const OPEN_VERB = String.raw`(?:open|show(?:\s+me)?|go\s+to|goto|take\s+me\s+to|navigate\s+to|bring\s+up|pull\s+up|launch|load|switch\s+to|display)`;
const HIDE_VERB = String.raw`(?:hide|close|remove|dismiss)`;

/** "explain", "tell me about", "what's happening" — the analysis half of a
 *  compound command like "open research and explain". */
const EXPLAIN_RE = /\b(explain|analys[ei]s?|analyz[ei]|tell me about|walk me through|what'?s (?:happening|going on)|break (?:it|this) down|insights?)\b/i;

// ---------------------------------------------------------------------------
// Panels
// ---------------------------------------------------------------------------

/**
 * Instrument-panel TABS, addressed via `/trade?view=` (see ChartPanel's
 * `initialView` and TradeWorkspace's `view` param).
 *
 * These are NOT dock panels. Option Chain / Depth / Technicals were folded
 * into ChartPanel as tabs (see ChartPanel's doc comment), and the legacy
 * `optionChain`/`depth` PanelKinds are hidden by default AND not rendered by
 * TradeWorkspace at all. An earlier version of this file resolved "show the
 * option chain" to `restorePanel('optionChain')`, which flipped a store flag
 * nothing reads — the assistant reported success and the screen didn't change.
 * Routing to the tab is the only thing that actually shows the chain.
 */
const VIEW_ALIASES: ReadonlyArray<{ view: string; label: string; aliases: string[] }> = [
  { view: 'optionChain', label: 'Option Chain', aliases: ['option chain', 'options chain', 'option-chain', 'chain'] },
  { view: 'depth', label: 'Market Depth', aliases: ['market depth', 'depth', 'order book'] },
  { view: 'technicals', label: 'Technicals', aliases: ['technicals', 'technical indicators', 'indicators'] },
  { view: 'markets', label: 'Markets', aliases: ['markets tab', 'market movers'] },
  // 'chart'/'charts' were MISSING here, so "show the chart" — the single most
  // obvious way to ask for this tab — matched nothing at all. Only 'candles'
  // and 'candlestick' worked, which nobody guesses. Bare 'chart' is safe
  // despite "open RELIANCE chart" also being a symbol command: the resolver
  // below folds `findSymbol` into the same href, so both phrasings land on the
  // same place.
  {
    view: 'charts',
    label: 'Charts',
    aliases: ['chart', 'charts', 'price chart', 'chart view', 'candles', 'candlestick'],
  },
];

/**
 * Dock panels the assistant can genuinely toggle — deliberately ONLY the three
 * that TradeWorkspace actually renders (`blotter`, `sentinel`, `news`). The
 * other PanelKinds still exist in the store for saved layouts, but nothing on
 * /trade renders them, so a command to show one would be a lie.
 */
const PANEL_ALIASES: ReadonlyArray<{ panel: PanelKind; label: string; aliases: string[]; needsPanelWord?: boolean }> = [
  { panel: 'blotter', label: 'Blotter', aliases: ['blotter', 'trade blotter'] },
  { panel: 'news', label: 'News', aliases: ['news feed', 'news'] },
  { panel: 'sentinel', label: 'Sentinel', aliases: ['sentinel'], needsPanelWord: true },
];

const THEME_ALIASES: ReadonlyArray<{ theme: ThemeName; aliases: string[]; label: string }> = [
  { theme: 'dark', aliases: ['dark mode', 'dark theme', 'night mode'], label: 'Dark' },
  { theme: 'light', aliases: ['light mode', 'light theme', 'day mode'], label: 'Light' },
  { theme: 'high-contrast', aliases: ['high contrast', 'high-contrast'], label: 'High contrast' },
];

const LAYOUT_IDS = ['scalping', 'swing', 'options', 'learning', 'research', 'minimal'] as const;

// ---------------------------------------------------------------------------
// Resolver
// ---------------------------------------------------------------------------

/**
 * Resolve an utterance to an executable plan, or null if it isn't a command.
 *
 * Ordering is significant — most specific first. A contract reference must be
 * tested before a bare symbol, or "NIFTY 24300 call" opens the NIFTY index
 * chart and silently drops the strike the user asked for.
 */
export function resolveCommand(text: string, today = new Date()): AssistantPlan | null {
  const t = text.trim();
  if (!t) return null;
  const lower = t.toLowerCase();

  return (
    matchContract(t, today) ??
    // Above matchTimeframe: "analyse the current chart on 5m" names a timeframe
    // and the word "chart", which matchTimeframe would take as "switch the
    // chart to 5m" and report done — an answer replaced by a control action.
    // Above matchTheme/matchPanel/matchSymbol for the same reason (see its
    // docblock). A detector phrasing is handed back to matchDetect inside it.
    matchAnalyze(t) ??
    matchTimeframe(t) ??
    matchDetect(t) ??
    // Above matchIndicator, not below it. "Mark the levels of liquidity"
    // satisfies LEVEL_VERB_RE ("mark the levels") and would be answered with
    // support and resistance — a different measurement, drawn confidently,
    // under the name of the one that was asked for. Above everything that
    // follows for the reason the module documents: each of those would turn a
    // request for an indicator into a navigation.
    matchUndrawable(t) ??
    matchIndicator(t) ??
    matchTheme(lower) ??
    matchOverlay(lower) ??
    matchLayout(lower) ??
    matchView(t) ??
    matchPanel(lower) ??
    matchChrome(lower) ??
    matchNav(lower) ??
    matchSymbol(t) ??
    null
  );
}

// --- option contract -------------------------------------------------------

function matchContract(text: string, today: Date): AssistantPlan | null {
  const c = parseContract(text, today);
  if (!c) return null;

  const href = contractHref(c);
  const label = `${c.symbol} ${c.strike} ${c.optionType} · ${c.expiryLabel}`;

  const steps = [
    `Parsed contract → ${c.symbol} ${c.strike} ${c.optionType}`,
    c.expiryImplied
      ? "No expiry named → using the chain's nearest expiry"
      : `Expiry → ${c.expiryLabel}${c.expiryPast ? ' (already passed)' : ''}`,
    `Opened ${href}`,
  ];

  // The assistant resolves and opens; it does not assert the contract trades.
  // If this strike isn't in the live chain, the Trade workspace surfaces that
  // itself rather than the assistant claiming a price that doesn't exist.
  let reply = `Opening ${label}.`;
  if (c.expiryImplied) {
    reply = `Opening ${label}. You didn't name an expiry, so I've left it on the chain's nearest one — say "of 21st July" to pin a specific expiry.`;
  } else if (c.expiryPast) {
    reply = `Opening ${label} — note that expiry has already passed, so this contract is settled, not live. Name a future date if you meant a tradeable one.`;
  }

  return commandPlan(reply, [{ type: 'selectSymbol', symbol: c.symbol }, { type: 'navigate', href }], steps);
}

// --- timeframe -------------------------------------------------------------

/**
 * Spoken timeframes → the store's `ChartTimeframe`.
 *
 * Longest phrase first, and "1 minute" before "1m", because the resolver takes
 * the first hit. Deliberately generous about phrasing ("5 min", "five minute",
 * "m5") and strict about the RESULT: everything here maps onto a value the
 * panel has a button for, checked by `timeframe.test.ts` against
 * `CHART_TIMEFRAMES` rather than eyeballed.
 */
const TIMEFRAME_ALIASES: ReadonlyArray<[phrase: string, tf: ChartTimeframe]> = [
  ['one minute', '1m'], ['1 minute', '1m'], ['1 min', '1m'], ['1m', '1m'], ['m1', '1m'],
  ['five minute', '5m'], ['5 minutes', '5m'], ['5 minute', '5m'], ['5 min', '5m'], ['5m', '5m'], ['m5', '5m'],
  ['fifteen minute', '15m'], ['15 minutes', '15m'], ['15 minute', '15m'], ['15 min', '15m'], ['15m', '15m'], ['m15', '15m'],
  ['one hour', '1H'], ['1 hour', '1H'], ['hourly', '1H'], ['60 min', '1H'], ['1h', '1H'],
  ['one day', '1D'], ['1 day', '1D'], ['daily', '1D'], ['1d', '1D'],
  ['one week', '1W'], ['1 week', '1W'], ['weekly', '1W'], ['1w', '1W'],
];

/**
 * Words that make a timeframe the OBJECT of the request rather than an
 * incidental mention.
 *
 * Without this, "what's the daily range on NIFTY" — a quote lookup — would be
 * captured here and answered by silently changing the chart, and "open the 15m
 * chart of RELIANCE" would set a timeframe while dropping the instrument. The
 * same collision class `matchDetect` documents for FVG, one layer down.
 */
const TIMEFRAME_INTENT_RE =
  /\b(timeframe|time frame|interval|candles?|chart|switch|change|set|make it|go to|show)\b/i;

/**
 * "change the timeframe to 5 minutes", "make it hourly", "switch to daily".
 *
 * Sits directly below contract parsing and above everything else, because a
 * timeframe phrase is short and collides with almost every other matcher —
 * "1D" is inside plenty of strings and `matchNav` would happily see "chart".
 */
/** First `TIMEFRAME_ALIASES` phrase named in `text`, or null. */
function parseTimeframe(text: string): ChartTimeframe | null {
  const lower = text.toLowerCase();
  for (const [phrase, tf] of TIMEFRAME_ALIASES) {
    if (new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower)) return tf;
  }
  return null;
}

function matchTimeframe(text: string): AssistantPlan | null {
  if (!TIMEFRAME_INTENT_RE.test(text)) return null;

  const lower = text.toLowerCase();
  for (const [phrase, tf] of TIMEFRAME_ALIASES) {
    if (!new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower)) continue;

    // A named instrument means "open X on 15m" — one request, two steps. The
    // symbol is set first so the timeframe lands on the instrument the user
    // asked about, not on whatever was already loaded.
    const sym = findSymbol(text);
    const actions: AssistantAction[] = sym
      ? [
          { type: 'selectSymbol', symbol: sym.symbol },
          { type: 'navigate', href: `/trade?symbol=${encodeURIComponent(sym.symbol)}` },
          { type: 'chartTimeframe', timeframe: tf },
        ]
      : [{ type: 'chartTimeframe', timeframe: tf }];

    return commandPlan(
      sym ? `${sym.symbol} on ${tf}.` : `Timeframe is now ${tf}.`,
      actions,
      [
        ...(sym ? [`Resolved symbol → ${sym.symbol}`] : []),
        `Parsed timeframe → ${tf} (from "${phrase}")`,
      ],
    );
  }
  return null;
}

// --- chart detection -------------------------------------------------------

/** Names for the one detector that exists. "Imbalance" is the same thing. */
const FVG_RE = /\b(fvgs?|fair\s+value\s+gaps?|imbalances?)\b/i;

/** "clear the fvgs", "get rid of the gaps". */
const ERASE_VERB = /\b(clear|erase|delete|get\s+rid\s+of|take\s+(?:them\s+)?off|remove|hide)\b/i;

/**
 * Phrasings that make the CHART the object of the question rather than the
 * concept: "what's the FVG **on this chart**" wants rectangles, "what is an
 * FVG" wants an explanation.
 */
const CHART_SCOPED_RE = /\b(on (?:the|this|my) chart|on screen|on the screen|right now|currently|here\b)/i;

/**
 * Detection commands — "FVG", "mark the fair value gaps", "clear the gaps".
 *
 * ── THE COLLISION THIS FUNCTION EXISTS TO NOT CAUSE ────────────────────────
 *
 * `router.ts` runs command resolution BEFORE concept questions, deliberately.
 * That ordering is safe for navigation ("open the FVG chart" really is
 * navigation) but it is a trap for a detector, because "what is a fair value
 * gap" contains the same words as "mark the fair value gaps". Resolving that
 * as a command would answer a question by drawing on the chart — precisely the
 * regression `concepts.ts` was written to fix, reintroduced from the other
 * side of the pipeline.
 *
 * So an explain-phrasing hands control back to `concepts.ts` by returning
 * null, using that module's own exported regex rather than a second copy of
 * it. The one exception is an utterance that names the chart as its subject,
 * where "what are the FVGs on this chart" is plainly a request to look.
 *
 * ── WHY THIS NAVIGATES ─────────────────────────────────────────────────────
 *
 * Detection needs a chart on screen, and this resolver is pure — it cannot see
 * which route the user is on. Opening `/trade` guarantees there is something to
 * draw on. It is reversible in one click, which is why `safety.ts` leaves the
 * whole plan in the `free` tier.
 */
function matchDetect(text: string): AssistantPlan | null {
  if (!FVG_RE.test(text)) return null;
  if (CONCEPT_EXPLAIN_RE.test(text) && !CHART_SCOPED_RE.test(text)) return null;

  if (ERASE_VERB.test(text)) {
    return commandPlan('Cleared the fair value gaps.', [{ type: 'chartClearDrawings', tag: 'fvg' }], [
      'Classified → clear drawings',
      'Removed the fvg layer (other drawings untouched)',
    ]);
  }

  return commandPlan(
    'Marking fair value gaps on the chart…',
    [
      { type: 'chartFocus' },
      { type: 'chartDetect', detector: 'fvg' },
    ],
    ['Classified → chart detection', 'Detector → fair value gaps'],
  );
}

/**
 * Prices the market has turned at before — "draw support and resistance",
 * "mark the levels", "clear the levels".
 */
/**
 * Phrasings that are unmistakably about price structure.
 *
 * Two words are deliberately NOT enough on their own, and both exclusions
 * exist because this matcher runs ABOVE `matchNav`:
 *
 *  · A bare "level" would take "open learning level 3" and answer it by
 *    drawing on a chart.
 *  · A bare "support" is worse, because the other meaning is the one a user
 *    reaches for when something is wrong: "contact support", "does TradeW
 *    support crypto". Drawing levels at someone asking for help is not a
 *    near miss, it is the opposite of an answer.
 *
 * So "support" counts when it is paired with resistance or qualifies a level,
 * and "resistance" counts alone — it has no second meaning here. This is the
 * same hijack `matchDetect` documents for "what is a fair value gap", one
 * word further out.
 */
const LEVELS_SUBJECT_RE =
  /\b(?:supports?\s*(?:and|&|\/|,)\s*resistances?|resistances?|(?:support|resistance|key|price|structural|chart|horizontal)\s+levels?|s\/r)\b/i;

/**
 * ...or when a drawing verb takes one of the words as its object, which
 * disambiguates it just as well: "mark the levels" and "draw the support" are
 * not requests to navigate anywhere or to open a help page.
 */
const LEVEL_VERB_RE =
  /\b(?:draw|mark|plot|highlight|add|clear|remove|erase|hide|delete)\s+(?:me\s+)?(?:the\s+)?(?:levels?|supports?|resistances?)\b/i;

/**
 * "Remove the existing indicator", "clear the indicators off the chart".
 *
 * The word "indicator" names the LAYER rather than any one entry, so this is
 * a clear instruction with no ambiguity about which one is meant — there is
 * one indicator tag. It resolved to nothing before: the removal verbs in
 * `LEVEL_VERB_RE` require their object to be a level, and "indicator" is not
 * one, so the utterance fell through the whole resolver and ended at the
 * brain. Asking to undo something and getting a navigation is worse than
 * asking to do something and getting one.
 */
const CLEAR_INDICATOR_RE =
  /\b(?:clear|remove|erase|delete|hide|take\s+off|get\s+rid\s+of)\b[^.]{0,30}?\bindicators?\b/i;

/**
 * A drawing verb, for disambiguating a bare indicator name.
 *
 * Wider than `LEVEL_VERB_RE` — it does not care what its object is, because
 * here the OBJECT is what has already been identified. Includes "put … on"
 * and "overlay" and, importantly, the removal verbs: asking to take an
 * indicator off a chart it was never on deserves the same honest answer as
 * asking to put it there.
 */
const DRAW_VERB_RE =
  /\b(?:draw|mark|plot|add|overlay|apply|put|show|display|highlight|identify|find|spot|locate|remove|clear|delete|hide|erase|take\s+off)\b/i;

/** "on the chart", "to my chart", "on this chart". */
const ON_A_CHART_RE = /\b(?:on|to|onto|over)\s+(?:the|this|my|that)?\s*charts?\b/i;

/**
 * Asked for something we cannot draw — say so, and do nothing.
 *
 * ── WHY THIS NEEDS A VERB OR A CHART, NOT JUST THE NOUN ────────────────────
 *
 * The noun alone is not a request. "What is RSI" is a question for
 * `concepts.ts`, "RSI is overbought" is a remark, and "the RSI strategy" is
 * about something else entirely. Refusing all of those would replace one kind
 * of wrong answer with another. So a bare noun passes through untouched, and
 * only a noun with a drawing verb beside it, or named as being on the chart,
 * is treated as a request to draw.
 *
 * The explain hand-back is the same one `matchDetect` and `matchIndicator`
 * use, with the same exception: naming the chart as the subject makes it a
 * request to look rather than a question about the concept.
 *
 * ── WHY IT IS A COMMAND WITH NO ACTIONS, AND `final` ───────────────────────
 *
 * `refusalPlan` is for the four BOUNDARY reasons in `RefusalReason` — advice,
 * orders, Sentinel, out-of-domain. Those are about what the assistant is
 * permitted to do, and this is about what the app can do; filing a capability
 * gap under a boundary would corrupt a union that exists to be read as a
 * safety statement. It carries no disclaimer for the reason the field
 * documents: a statement about the app's capabilities is not an analytical
 * claim.
 *
 * `final` is the load-bearing part. Without it the utterance goes on to the
 * conversation brain for a second opinion, and the brain's failure mode on a
 * request it cannot satisfy is exactly the navigation this function exists to
 * prevent — so an honest refusal would be overwritten by a confident one.
 */
function matchUndrawable(text: string): AssistantPlan | null {
  const thing = undrawableIn(text);
  if (!thing) return null;
  if (!DRAW_VERB_RE.test(text) && !ON_A_CHART_RE.test(text)) return null;
  if (CONCEPT_EXPLAIN_RE.test(text) && !CHART_SCOPED_RE.test(text)) return null;

  return {
    intent: 'command',
    reply: cannotDrawReply(thing),
    actions: [],
    steps: [
      `Classified → draw ${thing.label}`,
      'Not in the chart catalogue — nothing drawn, and you have not been moved',
    ],
    final: true,
  };
}

/**
 * Indicator commands.
 *
 * ── NAMES THE ENTRY, NEVER THE SETTINGS ────────────────────────────────────
 *
 * "Draw support and resistance at a 0.3% tolerance" resolves to exactly the
 * same action as "draw support and resistance". That is on purpose and it is
 * the whole design: the setting is measured on the bars that are loaded, by
 * the catalogue entry, against bars it did not measure on. A number lifted
 * out of a sentence is a number nobody measured, and the entry would have no
 * way to tell it from one it had chosen.
 *
 * ── THE SAME EXPLAIN COLLISION, AND THE SAME ANSWER ────────────────────────
 *
 * "What is support and resistance" is a question for `concepts.ts`, and it
 * shares every word with "show me support and resistance". Handled exactly as
 * `matchDetect` handles it, using that module's own regex rather than a
 * second copy: an explain-phrasing hands control back unless the utterance
 * names the chart as its subject.
 *
 * Navigates first for the reason `matchDetect` documents — this resolver is
 * pure and cannot see which route the user is on, and an indicator needs a
 * chart to be drawn on.
 */
function matchIndicator(text: string): AssistantPlan | null {
  const clearLayer = CLEAR_INDICATOR_RE.test(text);
  if (!clearLayer && !LEVELS_SUBJECT_RE.test(text) && !LEVEL_VERB_RE.test(text)) return null;
  if (CONCEPT_EXPLAIN_RE.test(text) && !CHART_SCOPED_RE.test(text)) return null;

  if (clearLayer || ERASE_VERB.test(text)) {
    return commandPlan(
      'Cleared the levels.',
      [{ type: 'chartClearDrawings', tag: 'indicator' }],
      [
        'Classified → clear drawings',
        'Removed the indicator layer (detections and your own drawings untouched)',
      ],
    );
  }

  return commandPlan(
    'Marking support and resistance…',
    [
      { type: 'chartFocus' },
      { type: 'chartIndicator', indicator: 'support-resistance' },
    ],
    ['Classified → indicator', 'Indicator → support and resistance'],
  );
}

// --- market analysis -------------------------------------------------------

/**
 * Verbs that mean "measure this market for me".
 *
 * Deliberately narrower than `EXPLAIN_RE` above: that one exists to spot the
 * analysis HALF of a compound navigation command, and matching "insights" or
 * "tell me about" here would turn "tell me about the Research page" into a
 * market read.
 */
const ANALYSE_VERB_RE =
  /\b(analys[ei]|analyz[ei]|analysis of|read (?:the )?(?:market|chart)|market read|how (?:is|does) .{1,30} (?:look|doing)|what (?:is|'s) .{1,30} doing)\b/i;

/** Phrasings that mean "the thing I am looking at" rather than a named symbol. */
const CURRENT_CHART_RE =
  /\b(this|the current|current|my|the active|active|on screen|on the screen)\s+(chart|market|symbol|instrument|timeframe)\b|\bthis\b\s*$/i;

/**
 * "Analyse NIFTY", "analyse NIFTY 15m", "analyse the current chart".
 *
 * ── WHY THIS SITS ABOVE `matchSymbol` AND `matchPanel` ─────────────────────
 *
 * Both would swallow it. `matchSymbol` resolves a bare "NIFTY" to *select the
 * NIFTY symbol*, so "analyse NIFTY" would silently become a symbol switch and
 * report success; `matchPanel` claims the word "chart", so "analyse the current
 * chart" would open the chart panel. Either outcome is the failure mode
 * `concepts.ts` was written about — an answer replaced by a plausible-looking
 * navigation.
 *
 * ── WHY IT EMITS NULLS INSTEAD OF DEFAULTS ─────────────────────────────────
 *
 * A missing symbol becomes `null`, not `'NIFTY'`. Defaulting would mean
 * "analyse this" silently measures an index the user may not be looking at and
 * presents the result as their chart. The executor resolves nulls against the
 * live workspace and says so plainly when it cannot.
 *
 * ── WHY IT DOES NOT NAVIGATE ───────────────────────────────────────────────
 *
 * Unlike `matchDetect`, this needs no chart on screen — the measurements come
 * from the engine, not from the bars in the browser. Navigating would move the
 * user somewhere they did not ask to go in order to answer a question.
 */
function matchAnalyze(text: string): AssistantPlan | null {
  // "Explain the current chart" is a market-read ask in everything but its
  // verb, and the verb was not admitted: the utterance fell past every
  // matcher to `matchView`, which claims the word "chart", and the user who
  // asked a question was moved to the charts tab and shown a tick. The verb
  // is admitted ONLY alongside a phrase that names the chart on screen as the
  // subject — "explain" on its own is `concepts.ts`'s word, and admitting it
  // generally would turn "explain fair value gaps" into a market read.
  const explainsThisChart = /\bexplain\b/i.test(text) && CURRENT_CHART_RE.test(text);
  if (!ANALYSE_VERB_RE.test(text) && !explainsThisChart) return null;
  // "find the FVGs and analyse them" is a detection request that happens to
  // use the word; it belongs to `matchDetect`.
  if (FVG_RE.test(text)) return null;

  // "what is NIFTY doing" is an analysis ask; "what is a fair value gap" is a
  // concept question and must reach `concepts.ts` untouched. The verb regex
  // above cannot separate them, so a concept-explain phrasing with no symbol in
  // it is handed back.
  const found = findSymbol(text);
  const wantsCurrent = CURRENT_CHART_RE.test(text);
  if (!found && !wantsCurrent) return null;

  // The same alias table `matchTimeframe` uses, so "analyse NIFTY hourly" and
  // "make it hourly" can never disagree about what "hourly" is — and the
  // result is always a `ChartTimeframe` the panel has a button for. A
  // timeframe the chart does not offer is not invented here.
  const timeframe = parseTimeframe(text);

  const symbol = found?.symbol ?? null;
  const target = symbol ?? 'the chart you have open';
  const on = timeframe ? ` on ${timeframe}` : '';

  return commandPlan(
    `Reading ${target}${on}…`,
    [{ type: 'analyzeMarket', symbol, timeframe }],
    [
      'Classified → market analysis',
      symbol ? `Symbol → ${symbol}` : 'Symbol → the active chart',
      timeframe ? `Timeframe → ${timeframe}` : 'Timeframe → the active chart’s',
    ],
  );
}

// --- theme -----------------------------------------------------------------

function matchTheme(lower: string): AssistantPlan | null {
  for (const { theme, aliases, label } of THEME_ALIASES) {
    if (aliases.some((a) => lower.includes(a))) {
      return commandPlan(`Switched to the ${label} theme.`, [{ type: 'setTheme', theme }], [`Theme → ${label}`]);
    }
  }
  return null;
}

// --- overlays --------------------------------------------------------------

function matchOverlay(lower: string): AssistantPlan | null {
  if (/\bcommand palette\b/.test(lower)) {
    return commandPlan('Command palette open.', [{ type: 'openOverlay', overlay: 'commandPalette' }], ['Opened command palette']);
  }
  if (/\b(keyboard )?shortcuts\b/.test(lower)) {
    return commandPlan('Here are the keyboard shortcuts.', [{ type: 'openOverlay', overlay: 'shortcuts' }], ['Opened shortcuts help']);
  }
  // "notifications page" is the full route; bare "notifications" is the drawer,
  // which is the faster surface for a glance.
  if (/\bnotifications?\b/.test(lower) && !/\b(page|screen|all)\b/.test(lower)) {
    return commandPlan('Notifications open.', [{ type: 'openOverlay', overlay: 'notifications' }], ['Opened notification centre']);
  }
  return null;
}

// --- layouts ---------------------------------------------------------------

function matchLayout(lower: string): AssistantPlan | null {
  // Require the word layout/preset — "options" and "research" are also a panel
  // and a route, and guessing wrong rearranges the user's whole workspace.
  if (!/\b(layout|preset|workspace layout)\b/.test(lower)) return null;
  for (const id of LAYOUT_IDS) {
    if (lower.includes(id)) {
      const name = id.charAt(0).toUpperCase() + id.slice(1);
      return commandPlan(`Applied the ${name} layout.`, [{ type: 'applyLayout', layoutId: id }], [`Layout → ${name}`]);
    }
  }
  return null;
}

// --- panels ----------------------------------------------------------------

function matchView(text: string): AssistantPlan | null {
  const lower = text.toLowerCase();
  // "hide the option chain" isn't meaningful for a tab — there's always exactly
  // one tab showing. Let those fall through rather than pretending to close it.
  if (new RegExp(`\\b${HIDE_VERB}\\b`).test(lower)) return null;

  for (const { view, label, aliases } of VIEW_ALIASES) {
    if (!aliases.some((a) => new RegExp(`\\b${a.replace(/-/g, '[- ]')}\\b`).test(lower))) continue;

    // Carry the symbol through when one was named ("show BANKNIFTY's chain"),
    // otherwise the tab opens on whatever instrument is already loaded.
    const sym = findSymbol(text);
    const params = new URLSearchParams();
    if (sym) params.set('symbol', sym.symbol);
    params.set('view', view);
    const href = `/trade?${params.toString()}`;

    const actions: AssistantAction[] = sym
      ? [{ type: 'selectSymbol', symbol: sym.symbol }, { type: 'navigate', href }]
      : [{ type: 'navigate', href }];

    return commandPlan(
      sym ? `${label} for ${sym.symbol}.` : `${label} is open.`,
      actions,
      [`Instrument view → ${label}`, `Opened ${href}`],
    );
  }
  return null;
}

function matchPanel(lower: string): AssistantPlan | null {
  const hidingIntent = new RegExp(`\\b${HIDE_VERB}\\b`).test(lower);
  const hasPanelWord = /\bpanel\b/.test(lower);

  for (const { panel, label, aliases, needsPanelWord } of PANEL_ALIASES) {
    if (needsPanelWord && !hasPanelWord) continue;
    if (!aliases.some((a) => new RegExp(`\\b${a.replace(/-/g, '[- ]')}\\b`).test(lower))) continue;

    return hidingIntent
      ? commandPlan(`Closed the ${label} panel.`, [{ type: 'hidePanel', panel }], [`Hid panel → ${label}`])
      : commandPlan(
          `${label} panel is open on the Trade workspace.`,
          [{ type: 'showPanel', panel }, { type: 'navigate', href: '/trade' }],
          [`Showed panel → ${label}`, 'Opened /trade'],
        );
  }
  return null;
}

// --- shell chrome ----------------------------------------------------------

function matchChrome(lower: string): AssistantPlan | null {
  if (/\b(collapse|expand|toggle|hide|show)\b.*\bsidebar\b/.test(lower) || /\bsidebar\b/.test(lower)) {
    return commandPlan('Toggled the sidebar.', [{ type: 'toggleSidebar' }], ['Toggled sidebar']);
  }
  if (/\bnew (workspace|tab)\b/.test(lower)) {
    return commandPlan('Created a new workspace tab.', [{ type: 'newWorkspaceTab' }], ['Added workspace tab']);
  }
  return null;
}

// --- navigation (resolved against the destination registry) -----------------

/**
 * Resolve a named place.
 *
 * Was derived from `NAV_ITEMS` alone, which is why "open crypto" stopped
 * working the day Crypto became a Markets venue tab instead of a sidebar
 * entry — see the doc comment in `destinations.ts`. The registry now covers
 * pages, venues and redirect aliases, so a sidebar refactor cannot silently
 * remove a capability again.
 */
function matchNav(lower: string): AssistantPlan | null {
  const hit = matchDestination(lower);
  if (!hit) return null;

  // Bare mention isn't a command — "how does the dashboard work" is a question
  // about the app, not a request to navigate. Require a verb, or that the whole
  // utterance is essentially just the destination's name.
  const hasVerb = new RegExp(`\\b${OPEN_VERB}\\b`).test(lower);
  const isBareName = lower.replace(/[^a-z0-9\s]/g, '').trim() === hit.matched;
  if (!hasVerb && !isBareName) return null;

  const { dest } = hit;
  const actions: AssistantAction[] = [{ type: 'navigate', href: dest.href }];
  const steps = [
    `Resolved "${hit.matched}" → ${dest.label}`,
    `Opened ${dest.href}`,
  ];

  // Compound command: "open research and explain". The navigation half runs
  // now. Reading a PAGE back is still not a capability — what exists is a
  // market read against a named symbol (`matchAnalyze`), which is a different
  // thing — so say what is actually available rather than implying a
  // narration of this screen is coming.
  if (EXPLAIN_RE.test(lower)) {
    return {
      intent: 'command',
      reply: `Opened ${dest.label}. I can't narrate a page back to you — what I can do is measure a market: say "analyse NIFTY" (or any symbol, on any timeframe) and I'll read you the real numbers.`,
      actions,
      steps: [...steps, 'Page narration → not a capability; market analysis is per-symbol'],
    };
  }

  return commandPlan(`Opened ${dest.label}.`, actions, steps);
}

// --- bare symbol -----------------------------------------------------------

function matchSymbol(text: string): AssistantPlan | null {
  const lower = text.toLowerCase();
  const hasVerb = new RegExp(`\\b${OPEN_VERB}\\b`).test(lower);
  const wantsChart = /\bchart\b/.test(lower);
  if (!hasVerb && !wantsChart) return null;

  const sym = findSymbol(text);
  if (!sym) return null;

  const href = `/trade?symbol=${encodeURIComponent(sym.symbol)}`;
  return commandPlan(
    `Opened ${sym.symbol}.`,
    [{ type: 'selectSymbol', symbol: sym.symbol }, { type: 'navigate', href }],
    [`Resolved symbol → ${sym.symbol}`, `Opened ${href}`],
  );
}
