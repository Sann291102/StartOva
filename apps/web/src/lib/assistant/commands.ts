import { matchDestination } from './destinations';
import type { ChartTimeframe, PanelKind, ThemeName } from '../store/workspaceStore';
import { commandPlan, type AssistantAction, type AssistantPlan } from './types';
import { EXPLAIN_RE as CONCEPT_EXPLAIN_RE } from './concepts';
import { readDrawingWish } from './drawingTalk';
import { readFvgRequest } from './fvgRequest';
import { readLevelWish } from './levelRequest';
import { NARRATION_MODES } from './narration';
import { TARA_TOOLS, searchChart, type ChartTool } from '../charts/vela/chartTools';
import { FVG_DEFAULT, FVG_MOST } from '../charts/fvg';
import { contractHref, findSymbol, parseContract } from './instruments';
import { averageLength, OTHER_INDICATORS, VELA_INDICATOR_ALIASES, velaIndicatorLabel } from '../charts/vela/chartControl';
import { STUDY_WORDS, studyAskedFor } from '../charts/studies/catalogue';

/**
 * The command grammar — STARTOVA-ASSISTANT.md §3/§5.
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
 * `initialView` and TradingWorkspace's `view` param).
 *
 * These are NOT dock panels. Option Chain / Depth / Technicals were folded
 * into ChartPanel as tabs (see ChartPanel's doc comment), and the legacy
 * `optionChain`/`depth` PanelKinds are hidden by default AND not rendered by
 * TradingWorkspace at all. An earlier version of this file resolved "show the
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
 * that TradingWorkspace actually renders (`blotter`, `sentinel`, `news`). The
 * other PanelKinds still exist in the store for saved layouts, but nothing on
 * /trade renders them, so a command to show one would be a lie.
 */
const PANEL_ALIASES: ReadonlyArray<{ panel: PanelKind; label: string; aliases: string[]; needsPanelWord?: boolean }> = [
  { panel: 'blotter', label: 'Blotter', aliases: ['blotter', 'trade blotter'] },
  { panel: 'news', label: 'News', aliases: ['news feed', 'news'] },
  { panel: 'sentinel', label: 'Intelligence', aliases: ['sentinel'], needsPanelWord: true },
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
  return withTheOthers(resolveOne(text, today), text, today);
}

function resolveOne(text: string, today: Date): AssistantPlan | null {
  const t = text.trim();
  if (!t) return null;
  const lower = t.toLowerCase();

  return (
    matchDrawingTalk(t) ??
    matchTaraDrawings(t) ??
    matchNarration(t) ??
    matchContract(t, today) ??
    matchStill(t) ??
    matchChartFind(t) ??
    // Above the tools and the studies: "draw the long position of the agent" is a trade that
    // was made, and not the position tool, which she does not have.
    matchAgentSetup(t) ??
    // Above the indicators and the studies: "anchored VWAP" is not VWAP, and "fixed range volume
    // profile" is not the profile of the screen.
    matchPlacedTool(t) ??
    // Above the timeframe and the symbol, which would take "… on 15m" and "… of RELIANCE"
    // for a request to open a chart and forget what was to be drawn on it.
    matchStudy(t) ??
    matchIndicator(t) ??
    matchAverage(t) ??
    // Above matchTimeframe: "analyse the current chart on 5m" names a timeframe
    // and the word "chart", which matchTimeframe would take as "switch the
    // chart to 5m" and report done — an answer replaced by a control action.
    // Above matchTheme/matchPanel/matchSymbol for the same reason (see its
    // docblock). A detector phrasing is handed back to matchDetect inside it.
    matchAnalyze(t) ??
    matchTimeframe(t) ??
    matchDetect(t) ??
    onChartNamed(matchVelaIndicator(t), t) ??
    matchToolInHand(t) ??
    matchTheme(lower) ??
    matchOverlay(lower) ??
    matchLayout(lower) ??
    matchView(t) ??
    (ASKS_ABOUT_RE.test(t) ? null : matchPanel(lower)) ??
    matchChrome(lower) ??
    matchNav(lower) ??
    matchSymbol(t) ??
    null
  );
}

// --- several drawings in one sentence ---------------------------------------

/** What is asked of every name in the list: "draw", "please mark the". */
const LEAD_RE = /^\s*(?:(?:please|can\s+you|now)\s+)*(?:draw|mark|show|plot|put|add|find|identify|remove|clear|hide|delete|erase|take\s+off)\b(?:\s+(?:me|all|the))*\s+/i;
/** "Support and resistance" is one drawing with two sides: its "and" parts nothing. */
const TWO_SIDES_RE = /\b(supports?|resist[ae]nces?)\s*(?:and|&)\s*(supports?|resist[ae]nces?)\b/gi;
const DRAWS: ReadonlySet<AssistantAction['type']> = new Set<AssistantAction['type']>(['chartStudy', 'chartIndicator', 'chartDetect', 'velaIndicator', 'agentSetup']);
const isDrawing = (a: AssistantAction | undefined): a is AssistantAction => !!a && DRAWS.has(a.type);
const namesChart = (p: AssistantPlan | null) => !!p?.actions.some((a) => a.type === 'navigate' || a.type === 'chartTimeframe');

/**
 * "Draw supply and demand zones" names two drawings, and a matcher takes one. Every name is
 * read again with the verb in front. The first reading stays when a name is not understood,
 * when each has a chart of its own, and when the words are one thing only together: "the
 * last swing high and low".
 */
function withTheOthers(first: AssistantPlan | null, text: string, today: Date): AssistantPlan | null {
  const lead = LEAD_RE.exec(text)?.[0], own = first?.actions.at(-1);
  if (!first || !lead || !isDrawing(own) || first.actions.slice(0, -1).some(isDrawing)) return first;
  const names = text.slice(lead.length).replace(TWO_SIDES_RE, '$1+$2').split(/\s*(?:,|&|\band\b)\s*/i).filter(Boolean);
  if (names.length < 2) return first;
  const parts = names.map((name) => resolveOne(lead + name.replace('+', ' and '), today));
  const drawn = new Map<string, AssistantAction>();
  for (const part of parts) {
    const action = part?.actions.at(-1);
    if (!isDrawing(action)) return first;
    drawn.set(JSON.stringify(action), action);
  }
  if (drawn.size < 2 || !drawn.has(JSON.stringify(own)) || parts.filter(namesChart).length > 1) return first;
  return { ...first, actions: [...first.actions.slice(0, -1), ...Array.from(drawn.values())], steps: parts.flatMap((p) => p?.steps ?? []) };
}

// --- Tara's own drawings ---------------------------------------------------

const TAKE_AWAY = String.raw`(?:clear|erase|delete|remove|hide|wipe|get\s+rid\s+of)`;
/** "Clear your drawings", "remove what you drew". "Clear my drawings" is the person's own: see OWN_DRAWINGS_RE. */
const TARAS_DRAWINGS_RE = new RegExp(
  String.raw`\b${TAKE_AWAY}\s+(?:all\s+)?(?:of\s+)?(?:your|tara[’']?s)\s+(?:own\s+)?(?:drawings?|lines?|work)\b|\b${TAKE_AWAY}\s+(?:everything|all|what(?:ever)?)\s+(?:that\s+)?you(?:[’']ve|\s+have)?\s+(?:drew|drawn)\b`,
  'i',
);
const UNDO_RE = /^\s*(?:please\s+)?(?:undo(?:\s+(?:that|it|this|the\s+last(?:\s+(?:one|drawing|line))?))?|take\s+(?:that|it)\s+back|remove\s+the\s+last\s+(?:one|drawing|line))\s*[.!]?\s*$/i;
const KEEP_BOTH_RE = /^\s*(?:please\s+)?keep\s+(?:them\s+)?(?:both|all)\s*[.!]?\s*$/i;

/** "What is drawn on this chart?", "which indicators are on the chart". */
const ON_CHART_RE = /\b(?:what|which|list)\b.*\b(?:drawn|drawings?|indicators?|annotations?|marked)\b.*\b(?:on\s+)?(?:the|this|my)\s+chart\b|\bwhat\s+(?:have|did)\s+you\s+(?:drawn?|drew|marked?)\b/i;
const CLEAR_CHART_RE = new RegExp(String.raw`^\s*(?:please\s+)?(?:${TAKE_AWAY}|clean(?:\s+up)?|reset)\s+(?:up\s+)?(?:the|this|my)\s+chart\s*[.!]?\s*$`, 'i');
const ALL_INDICATORS_RE = new RegExp(String.raw`\b(?:${TAKE_AWAY}|turn\s+off|disable)\s+(?:(?:all|every)\s+(?:of\s+)?(?:the\s+|my\s+)?indicators?\b|(?:the|my)\s+indicators\s*[.!]?\s*$)`, 'i');

/** "Why did you draw this trend line?", "why is it gone", "show only confirmed structures". */
function matchDrawingTalk(text: string): AssistantPlan | null {
  const wish = readDrawingWish(text);
  if (!wish) return null;
  const reply = { why: 'Let me read what I noted when I drew it.', gone: 'Let me read what I noted.', confirmed: 'Checking which of them are confirmed…', outdated: 'Checking each of them on the bars of now…' }[wish.op];
  return commandPlan(reply, [{ type: 'chartFocus' }, { type: 'drawingTalk', ...wish }], [`Drawings → ${wish.op}`]);
}

function matchTaraDrawings(text: string): AssistantPlan | null {
  if (UNDO_RE.test(text)) return commandPlan('Taking it back…', [{ type: 'taraDrawings', op: 'undo' }], ['Take back the last request']);
  if (KEEP_BOTH_RE.test(text)) return commandPlan('Bringing it back…', [{ type: 'taraDrawings', op: 'keep' }], ['Bring back the average']);
  if (ON_CHART_RE.test(text)) return commandPlan('Let me look.', [{ type: 'taraDrawings', op: 'list' }], ['Read what is on this chart']);
  if (CLEAR_CHART_RE.test(text)) return commandPlan('Clearing my drawings. Your own drawings and the indicators stay.', [{ type: 'taraDrawings', op: 'clear' }], ['Remove everything Tara drew on this chart']);
  if (ALL_INDICATORS_RE.test(text)) return commandPlan('Taking the indicators off…', [{ type: 'velaIndicator', indicator: 'all', op: 'remove' }], ['Remove every indicator on this chart']);
  if (TARAS_DRAWINGS_RE.test(text)) return commandPlan('Clearing my drawings…', [{ type: 'taraDrawings', op: 'clear' }], ['Remove everything Tara drew on this chart']);
  return null;
}

// --- how much she explains -------------------------------------------------

const MODE_RE = /\b(teaching|teach|normal|silent|quiet)\s+mode\b/i;

/** "Just draw it, no show", "without the star", "draw at once"; and back: "show the star again". */
const NO_MOTION_RE = /\bno\s+show\b|\b(?:no|without(?:\s+the)?|stop\s+the|turn\s+off(?:\s+the)?|hide\s+the)\s+(?:moving\s+)?(?:star|animations?|motion)\b|\bdraw\s+(?:it\s+|everything\s+)?at\s+once\b/i;
const MOTION_RE = /\b(?:turn\s+on|show|start|bring\s+back|with)\s+(?:me\s+)?(?:the\s+|your\s+)?(?:moving\s+)?(?:star|animations?|motion)(?:\s+again)?\s*[.!]?\s*$/i;

function matchNarration(text: string): AssistantPlan | null {
  if (NO_MOTION_RE.test(text)) return commandPlan('From now on I draw at once, without the moving star.', [{ type: 'setMotion', on: false }], ['Moving star → off']);
  if (MOTION_RE.test(text)) return commandPlan('The star shows how I draw again.', [{ type: 'setMotion', on: true }], ['Moving star → on']);
  const said = MODE_RE.exec(text)?.[1]?.toLowerCase();
  if (!said || CONCEPT_EXPLAIN_RE.test(text)) return null;
  const mode = said.startsWith('teach') ? 'teaching' : said === 'normal' ? 'normal' : 'silent';
  const { label, hint } = NARRATION_MODES.find((m) => m.id === mode)!;
  return commandPlan(`${label} mode. ${hint}.`, [{ type: 'setNarration', mode }], [`Mode → ${label}`]);
}

// --- the setup of an agent's trade -----------------------------------------

const DRAWS_IT = String.raw`(?:re)?draw|mark|plot|put|show|display`;
const SETUP = String.raw`set[\s-]?ups?`;
const AGENTS = String.raw`agents?(?:[’']?s)?[’']?`;
const LONG_SHORT = String.raw`(?:long|short|long\s*(?:/|or|and)\s*short)\s+positions?`;
/**
 * "Draw the setup", "show me the setup of this trade", "draw a long position": nothing else in
 * the sentence, so the trade of this chart is meant, or the answer is that there is none.
 */
const BARE = String.raw`(?:(?:also|again|up|the|a|this|that|its|your)\s+)*(?:(?:trade\s+)?${SETUP}|${LONG_SHORT})`;
const BARE_RE = new RegExp(String.raw`^\s*(?:(?:hey|tara|please|can\s+you|now|also|again)\b[\s,]*)*(?:${DRAWS_IT}|${TAKE_AWAY}|take\s+off)\s+(?:me\s+)?${BARE}(?:\s*(?:,|&|\band\b|\bwith\b)\s*${BARE})*(?:\s+(?:again|here|(?:on|from|off)\s+(?:the|this|my)\s+chart|(?:of|for|behind)\s+(?:the|this|that)\s+(?:trade|position|contract)))*\s*[.!?]*\s*$`, 'i');
/** A person's own position box may stand there too, so only the word "setup" or "agent" takes one off. */
const NAMES_IT_RE = new RegExp(String.raw`\b(?:${SETUP}|${AGENTS})(?!\w)`, 'i');
/** The agent is named, with its setup, its trade or its position. "Show the agent's trades" alone is a list. */
const AGENTS_SETUP_RE = new RegExp(String.raw`\b(?:${DRAWS_IT}|${TAKE_AWAY}|take\s+off)\b.*\b(?:${AGENTS}\b.*\b${SETUP}|${SETUP}\b.*\b${AGENTS})(?!\w)`, 'i');
const AGENTS_TRADE_RE = new RegExp(String.raw`\b(?:(?:re)?draw|mark|plot|put|${TAKE_AWAY}|take\s+off)\b.*\b(?:${AGENTS}\s+(?:(?:open|own|last|long|short|paper)\s+)*(?:positions?|trades?)|(?:positions?|trades?)\s+(?:of|for|by|from)\s+(?:the\s+|an\s+)?${AGENTS})(?!\w)|\bshow\b.*\b${AGENTS}\s+(?:(?:long|short|open)\s+)?(?:position|trade)\b.*\bon\s+(?:the|this|my)\s+chart\b`, 'i');

/** "Show me the setups" asks for a list of them, and not for the one on this chart. */
const LIST_RE = new RegExp(String.raw`\b(?:show|display)\b.*\bset[\s-]?ups\b`, 'i');

function matchAgentSetup(text: string): AssistantPlan | null {
  if (LIST_RE.test(text) && !new RegExp(String.raw`\b${AGENTS}(?!\w)`, 'i').test(text)) return null;
  if (![BARE_RE, AGENTS_SETUP_RE, AGENTS_TRADE_RE].some((re) => re.test(text)) || CONCEPT_EXPLAIN_RE.test(text)) return null;
  if (TAKE_OFF_RE.test(text)) return !NAMES_IT_RE.test(text) ? null : commandPlan('Taking the setup off…', [{ type: 'agentSetup', op: 'remove' }], ['Setup of the agent’s trade → remove']);
  const action = { type: 'agentSetup', op: 'draw' } as const;
  // Without a name it is the chart that is open. She opens no other one to look for a trade.
  return commandPlan('Looking for the agent’s trade on this chart…', findSymbol(text) ? onNamedChart(text, action) : [action], ['Setup of the agent’s trade → draw']);
}

// --- studies ---------------------------------------------------------------

/** The chart a drawing is asked for: the one that is open, or the one that is named. */
function onNamedChart(text: string, action: AssistantAction): AssistantAction[] {
  const named = findSymbol(text);
  const timeframe = parseTimeframe(text);
  return [
    ...(named
      ? ([{ type: 'selectSymbol', symbol: named.symbol }, { type: 'navigate', href: `/trade?symbol=${encodeURIComponent(named.symbol)}` }] satisfies AssistantAction[])
      : ([{ type: 'chartFocus' }] satisfies AssistantAction[])),
    ...(timeframe ? ([{ type: 'chartTimeframe', timeframe }] satisfies AssistantAction[]) : []),
    action,
  ];
}

/** "Add RSI on RELIANCE": the same plan, on the chart that is named. */
function onChartNamed(plan: AssistantPlan | null, text: string): AssistantPlan | null {
  const [focus, action, ...more] = plan?.actions ?? [];
  if (!plan || focus?.type !== 'chartFocus' || !action || more.length || (!findSymbol(text) && !parseTimeframe(text))) return plan;
  return { ...plan, actions: onNamedChart(text, action) };
}

const TAKE_OFF_RE = new RegExp(String.raw`^\s*(?:please\s+|can\s+you\s+|now\s+)*(?:${TAKE_AWAY}|take\s+off)\b`, 'i');
/** Words that point at the chart in front of the person. */
const POINTS_RE = /\b(this|that|these|those|there|it|here|last|latest|today|my|example)\b/i;

function matchStudy(text: string): AssistantPlan | null {
  // What traded at each price inside a bar has a view of its own, for subscribers.
  if (/\b(open|show|see|view)\b.*\bfoot\s?print\b/i.test(text)) {
    return commandPlan('Opening Intelligence. The footprint of a bar is there, for subscribers and where it is recorded.', [{ type: 'navigate', href: '/intelligence?view=footprint' }], ['The footprint is a view of Intelligence']);
  }
  const study = studyAskedFor(text);
  if (!study) return null;
  // "Remove the trend line" has the words of a trend line, and must not draw one.
  if (TAKE_OFF_RE.test(text)) return commandPlan(`Taking it off: ${STUDY_WORDS[study].name.toLowerCase()}.`, [{ type: 'chartStudy', study, op: 'remove' }], [`Study → remove ${STUDY_WORDS[study].name.toLowerCase()}`]);
  // "What is a double top?" asks what the word means. "What is this candle?" asks about the chart.
  if (study !== 'explain' && study !== 'structure-change' && CONCEPT_EXPLAIN_RE.test(text) && !CHART_SCOPED_RE.test(text) && !POINTS_RE.test(text)) return null;
  return commandPlan('Let me look at the bars.', onNamedChart(text, { type: 'chartStudy', study }), [`Study → ${STUDY_WORDS[study].label.toLowerCase()}`]);
}

/** "Add the 200 average", "20 EMA", "SMA 50", "add one more average". */
const AVERAGE_RE = /\b(\d{1,3})[\s-]*(?:bar|day|period)?s?[\s-]*(simple moving average|exponential moving average|moving average|average|sma|ema|ma)\b(?!\s+(?:true|directional|volume|price|daily))|\b(simple moving average|exponential moving average|moving average|average|sma|ema|ma)\s*(?:of\s+)?(\d{1,3})\b/i;
const MORE_AVERAGE_RE = /\b(?:one\s+more|another)\s+(?:moving\s+)?average\b/i;

function matchAverage(text: string): AssistantPlan | null {
  if (CONCEPT_EXPLAIN_RE.test(text) && !CHART_SCOPED_RE.test(text)) return null;
  if (!VELA_ADD_VERB.test(text)) return null;
  if (MORE_AVERAGE_RE.test(text)) {
    return commandPlan('Adding one more average…', onNamedChart(text, { type: 'velaIndicator', indicator: 'sma', op: 'add', more: true }), ['Indicator → one more average']);
  }
  const hit = AVERAGE_RE.exec(text);
  const length = averageLength(Number(hit?.[1] ?? hit?.[4]));
  if (!hit || !length) return null;
  const name = (hit[2] ?? hit[3])!.toLowerCase();
  const indicator = name === 'ema' || name.startsWith('exponential') ? 'ema' : 'sma';
  return commandPlan(`Adding the ${length}-bar average…`, onNamedChart(text, { type: 'velaIndicator', indicator, op: 'add', length }), [`Indicator → ${indicator} ${length}`]);
}

// --- option contract -------------------------------------------------------

function matchContract(text: string, today: Date): AssistantPlan | null {
  const c = parseContract(text, today);
  if (!c) return null;

  const href = contractHref(c);
  const label = `${c.symbol} ${c.strike} ${c.optionType} · ${c.expiryLabel}`;

  const actions: AssistantAction[] = [{ type: 'selectSymbol', symbol: c.symbol }, { type: 'navigate', href }];
  const steps = [
    `Parsed contract → ${c.symbol} ${c.strike} ${c.optionType}`,
    c.expiryImplied
      ? "No expiry named → using the chain's nearest expiry"
      : `Expiry → ${c.expiryLabel}${c.expiryPast ? ' (already passed)' : ''}`,
    `Opened ${href}`,
  ];

  // Compound contract requests ("draw FVG in NIFTY 25800 CE 22 dec",
  // "draw FVG in NIFTY 25800 CE 22 dec and remove RSI",
  // "clear FVG in NIFTY 25800 CE 22 dec and plot VWAP") evaluate each chart
  // sub-command against its OWN local clause so verbs never bleed across them.
  const clauses = text
    .split(/\s*(?:;|\bthen\b|\band then\b|\bafter that\b|\band\b|,)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const clauseFor = (re: RegExp): string => clauses.find((cl) => re.test(cl)) ?? text;

  const extras: string[] = [];
  const tf = parseTimeframe(text);
  if (tf) {
    actions.push({ type: 'chartTimeframe', timeframe: tf });
    steps.push(`Timeframe → ${tf}`);
    extras.push(`on ${tf}`);
  }
  if (FVG_RE.test(text)) {
    const fvg = matchDetect(clauseFor(FVG_RE));
    if (fvg && !fvg.actions.length) return fvg;
    if (fvg) {
      const fvgActions = fvg.actions.filter((a) => a.type !== 'chartFocus');
      actions.push(...fvgActions);
      steps.push(...fvg.steps);
      extras.push(fvgActions.some((a) => a.type === 'chartClearDrawings') ? 'clearing FVGs' : 'marking FVGs');
    }
  }
  // Whole first: "support and resistance" is one thing and two clauses.
  if (readLevelWish(text)) {
    const sr = matchIndicator(clauses.filter((cl) => /support|resist|levels|zones/i.test(cl)).join(' and ') || text);
    if (sr) {
      const srActions = sr.actions.filter((a) => a.type === 'chartIndicator');
      actions.push(...srActions);
      steps.push(...sr.steps);
      extras.push(srActions.some((a) => a.type === 'chartIndicator' && a.op === 'remove') ? 'clearing levels' : 'marking S&R');
    }
  }
  for (const cl of clauses) {
    const tool = matchPlacedTool(cl);
    if (tool) {
      actions.push(...tool.actions.filter((a) => a.type === 'chartTool'));
      steps.push(...tool.steps);
      break;
    }
    const vela = matchVelaIndicator(cl);
    if (!vela) continue;
    const velaActions = vela.actions.filter((a) => a.type !== 'chartFocus');
    actions.push(...velaActions);
    steps.push(...vela.steps);
    const vAct = velaActions.find((a) => a.type === 'velaIndicator');
    if (vAct && vAct.type === 'velaIndicator') {
      extras.push(`${vAct.op === 'add' ? 'adding' : 'removing'} ${velaIndicatorLabel(vAct.indicator)}`);
    }
    break;
  }

  // The assistant resolves and opens; it does not assert the contract trades.
  // If this strike isn't in the live chain, the Trade workspace surfaces that
  // itself rather than the assistant claiming a price that doesn't exist.
  const suffix = extras.length ? ` and ${extras.join(', ')}` : '';
  let reply = `Opening ${label}${suffix}.`;
  if (c.expiryImplied) {
    reply = `Opening ${label}${suffix}. You didn't name an expiry, so I've left it on the chain's nearest one — say "of 21st July" to pin a specific expiry.`;
  } else if (c.expiryPast) {
    reply = `Opening ${label}${suffix} — note that expiry has already passed, so this contract is settled, not live. Name a future date if you meant a tradeable one.`;
  }

  return commandPlan(reply, actions, steps);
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
/** "15-minute" and "15 minute" are one phrase. */
const withoutHyphens = (text: string) => text.toLowerCase().replace(/(\w)-(?=min|hour|day|week)/g, '$1 ');
/** First `TIMEFRAME_ALIASES` phrase named in `text`, or null. */
function parseTimeframe(text: string): ChartTimeframe | null {
  const lower = withoutHyphens(text);
  for (const [phrase, tf] of TIMEFRAME_ALIASES) {
    if (new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower)) return tf;
  }
  return null;
}

function matchTimeframe(text: string): AssistantPlan | null {
  if (!TIMEFRAME_INTENT_RE.test(text)) return null;

  const lower = withoutHyphens(text);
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

/** "clear my drawings": what the person drew by hand. `safety.ts` asks before it runs. */
const OWN_DRAWINGS_RE = /\b(?:clear|erase|delete|remove|get\s+rid\s+of)\s+(?:all\s+)?(?:of\s+)?(?:my|the|every|these)?\s*(?:own\s+|manual\s+)?drawings?\b/i;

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
  if (OWN_DRAWINGS_RE.test(text)) {
    return commandPlan('Done. Your drawings are gone.', [{ type: 'chartClearDrawings', tag: 'user' }], ['Remove every drawing you made on this chart']);
  }
  if (!FVG_RE.test(text)) return null;
  if (CONCEPT_EXPLAIN_RE.test(text) && !CHART_SCOPED_RE.test(text)) return null;

  if (ERASE_VERB.test(text)) {
    return commandPlan('Cleared the fair value gaps.', [{ type: 'chartClearDrawings', tag: 'fvg' }], [
      'Classified → clear drawings',
      'Removed the fvg layer (other drawings untouched)',
    ]);
  }

  const request = readFvgRequest(text);
  // Settled: nothing is opened or drawn, and no other answer is looked for.
  if ('tooMany' in request) return { ...commandPlan(`I can draw ${FVG_MOST} fair value gaps at most. Ask for ${FVG_MOST} or fewer.`, [], [`Asked for ${request.tooMany}, the limit is ${FVG_MOST}`]), final: true };
  const plain = request.count === FVG_DEFAULT && request.pick === 'major' && !request.exact;

  return commandPlan(
    'Marking fair value gaps on the chart…',
    [
      { type: 'chartFocus' },
      { type: 'chartDetect', detector: 'fvg', ...(plain ? {} : { request }) },
    ],
    ['Classified → chart detection', 'Detector → fair value gaps'],
  );
}

/**
 * Support and resistance: draw, take off, explain, or measure again. What a sentence means
 * is read in `levelRequest.ts`; the two sides are independent, and a request names no price.
 * "Contact support" and "what is resistance" are not for the chart and come back as null.
 */
function matchIndicator(text: string): AssistantPlan | null {
  const wish = readLevelWish(text);
  if (!wish) return null;
  const { op, side } = wish, what = side ?? 'support and resistance';
  const action: AssistantAction = { type: 'chartIndicator', indicator: 'support-resistance', ...wish };
  if (op === 'remove') return commandPlan(`Taking off ${what}.`, [action], [`Levels → remove ${what}`]);
  const reply = { draw: `Looking for ${what} on the bars you see…`, explain: 'Let me read the levels again on the bars of now.', again: 'Measuring again on these bars…' }[op];
  return commandPlan(reply, onNamedChart(text, action), [`Levels → ${op} ${what}`]);
}

// --- Vela native indicators ------------------------------------------------

const VELA_ADD_VERB = /\b(add|draw|plot|show|put|apply|enable|turn\s+on|overlay)\b/i;
const VELA_REMOVE_VERB = /\b(remove|hide|delete|erase|clear|disable|turn\s+off|take\s+off)\b/i;

/**
 * Built-in Vela native indicators ("add VWAP", "plot Bollinger Bands",
 * "remove RSI", "hide SuperTrend"). Requires an explicit add/remove verb so
 * statements like "RSI is high" or "explain VWAP" never touch the chart.
 */
/** "I still see it", "it's still there": after a removal that left something. */
const STILL_RE = /^\s*(?:but\s+|no,?\s+)?(?:(?:i|we)\s+(?:can\s+)?still\s+see\s+(?:it|that|them|this|volume)|(?:it|that|they|volume)(?:[’']?s|\s+is|\s+are)?\s+still\s+(?:there|here|visible|showing|on\b.*))\s*[.!]*\s*$/i;
const matchStill = (text: string): AssistantPlan | null =>
  STILL_RE.test(text) ? commandPlan('Let me look again.', [{ type: 'chartTool', tool: 'any', op: 'still' }], ['Look what is left on the chart']) : null;

const SEARCHES = /\b(?:search|find|look(?:ing)?\s+(?:for|up)|list)\b/i;
const HAS_WHICH = /\b(?:which|what)\b.*\b(?:indicators|tools)\b.*\b(?:have|has|available|there|can|support|offer)\b/i;
const FILLER = /\b(?:please|can|could|you|tara|search|find|look(?:ing)?|for|up|list|all|any|some|the|a|an|me|which|what|do|does|have|has|are|is|there|available|support|offer|chart|charts|this|on|in|of|to|with|and|show|indicators?|(?:drawing\s+)?tools?|vela|i|we)\b/gi;

/** "Search for momentum indicators", "which indicators do you have", "search vwap". */
function matchChartFind(text: string): AssistantPlan | null {
  const searches = SEARCHES.test(text);
  if (!searches && !HAS_WHICH.test(text)) return null;
  // "Search for resistance", "look for a triangle": on the bars, and not in the library, unless an indicator or a tool is named.
  if (!/\b(?:indicators?|tools?)\b/i.test(text) && (readLevelWish(text) || (/\blook(?:ing)?\s+for\b/i.test(text) && studyAskedFor(text)))) return null;
  const words = text.replace(FILLER, ' ').replace(/[^\w%&/ -]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  // Without the word "indicator" or "tool" it has to be a name of one: "search for RELIANCE" is a stock.
  if (!/\b(?:indicators?|tools?)\b/i.test(text) && !(/\b(?:search|look)\b/i.test(text) && words && searchChart(words, [...VELA_INDICATOR_ALIASES, ...OTHER_INDICATORS].map((e) => ({ type: e.id, title: e.label })), TARA_TOOLS.values(), (id) => VELA_INDICATOR_ALIASES.find((e) => e.id === id)?.aliases ?? []).length)) return null;
  return commandPlan('Searching what the chart has…', [{ type: 'chartFocus' }, { type: 'chartFind', words }], [words ? `Search → ${words}` : 'Search → everything']);
}

const spoken = (name: string) => name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9 ]+/g, ' ').trim().replace(/\s+/g, '[\\s/-]+');
const toolNamed = (text: string, wanted: (tool: ChartTool) => boolean): ChartTool | null =>
  Array.from(TARA_TOOLS.values()).filter(wanted).flatMap((tool) => [tool.label, ...(tool.also ?? [])].map((name) => ({ tool, name })))
    .sort((a, b) => b.name.length - a.name.length)
    .find(({ name }) => new RegExp(`\\b${spoken(name)}\\b`, 'i').test(text.replace(/&/g, 'and')))?.tool ?? null;

/** The tools Tara places herself: a volume profile of a range, an anchored VWAP, a measured range. */
function matchPlacedTool(text: string): AssistantPlan | null {
  if (CONCEPT_EXPLAIN_RE.test(text) && !CHART_SCOPED_RE.test(text)) return null;
  const tool = toolNamed(text, (x) => !!x.place);
  if (!tool) return null;
  if (VELA_REMOVE_VERB.test(text)) return commandPlan(`Removing the ${tool.label}…`, [{ type: 'chartTool', tool: tool.id, op: 'remove' }], [`Tool → ${tool.id}`]);
  if (!VELA_ADD_VERB.test(text) && !/\b(?:use|give|mark|measure|need|want)\b/i.test(text) && text.trim().split(/\s+/).length > 5) return null;
  const from = /\b(?:today|day|session|open(?:ing)?)\b/i.test(text) ? 'day' : /\blow(?:est)?\b/i.test(text) ? 'low' : /\bhigh(?:est)?\b/i.test(text) ? 'high' : null;
  return commandPlan(`Drawing the ${tool.label}…`, onNamedChart(text, { type: 'chartTool', tool: tool.id, op: 'draw', ...(from ? { from } : {}) }), [`Tool → ${tool.id}`]);
}

/** Every other tool goes into the person's hand: "use the pitchfork", "give me the rectangle tool". */
function matchToolInHand(text: string): AssistantPlan | null {
  if (CONCEPT_EXPLAIN_RE.test(text)) return null;
  const tool = toolNamed(text, (x) => !x.place);
  if (!tool) return null;
  // Everyday words such as "text" or "path" need the word "tool" beside them.
  const everyday = !/\s/.test(tool.label) && !['Rectangle', 'Ellipse', 'Triangle', 'Pitchfork', 'Polyline', 'Highlighter', 'Magnifier', 'Gartley'].includes(tool.label);
  if (everyday && !/\btool\b/i.test(text)) return null;
  if (VELA_REMOVE_VERB.test(text)) return commandPlan(`Removing the ${tool.label}…`, [{ type: 'chartTool', tool: tool.id, op: 'remove' }], [`Tool → ${tool.id}`]);
  if (!/\b(?:use|pick|select|take|give|add|draw|open|need|want|tool)\b/i.test(text)) return null;
  return commandPlan(`Taking the ${tool.label} tool…`, onNamedChart(text, { type: 'chartTool', tool: tool.id, op: 'draw' }), [`Tool → ${tool.id}`]);
}

/** "Remove the drawn volume": the second verb describes the thing. */
const REMOVE_DRAWN_RE = new RegExp(String.raw`\b(?:remove|hide|delete|erase|clear|take\s+off)\s+(?:the\s+|that\s+|this\s+)?(?:draw|drawn|drawing|plotted|added)\b`, 'i');

function matchVelaIndicator(text: string): AssistantPlan | null {
  // "How much does it move per bar?" names no indicator and still means one. With a stock
  // in it, it is a question about that stock's price, and not for the chart.
  const asked = VELA_INDICATOR_ALIASES.find((e) => e.ask?.test(text));
  if (asked && !VELA_REMOVE_VERB.test(text) && (VELA_ADD_VERB.test(text) || !findSymbol(text))) {
    const percent = asked.id === 'ma-envelope' ? Number(/(\d+(?:\.\d+)?)\s*(?:%|percent)/i.exec(text)?.[1]) : NaN;
    return commandPlan(
      `Adding ${asked.label} to the chart…`,
      [{ type: 'chartFocus' }, { type: 'velaIndicator', indicator: asked.id, op: 'add', ...(percent > 0 && percent <= 50 ? { percent } : {}) }],
      ['Classified → Vela indicator (add)', `Indicator → ${asked.id}`],
    );
  }
  if (CONCEPT_EXPLAIN_RE.test(text) && !CHART_SCOPED_RE.test(text)) return null;
  const wantsRemove = VELA_REMOVE_VERB.test(text);
  const wantsAdd = VELA_ADD_VERB.test(text);
  if (!wantsAdd && !wantsRemove) return null;

  const lower = text.toLowerCase();
  // Match longest alias first so "bollinger bands" wins over "bb".
  // The library's other names only with a plain "add" or "remove": "show momentum" is no such request.
  const plain = /\b(add|draw|plot|put|apply|enable|overlay|turn\s+on)\b/i.test(text) || wantsRemove;
  const candidates = [...VELA_INDICATOR_ALIASES, ...(plain ? OTHER_INDICATORS : [])].flatMap((entry) =>
    entry.aliases.map((alias) => ({ entry, alias })),
  ).sort((a, b) => b.alias.length - a.alias.length);

  for (const { entry, alias } of candidates) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`(?<![\\w%])${escaped}(?!\\w)`, 'i').test(lower)) continue;

    // Avoid hijacking quote-style phrasing ("show volume of RELIANCE",
    // "show me the price and volume of NIFTY").
    if (
      entry.id === 'volume' &&
      !wantsRemove &&
      /\b(price\s+and\s+volume|volume\s+(?:of|for|on)\b|(?:day|today|trading)\s+volume)\b/i.test(lower)
    ) {
      return null;
    }

    // Prefer whichever verb appears closest before the indicator alias so
    // "clear FVG and plot VWAP" resolves to add, not remove.
    const idx = lower.search(new RegExp(`(?<![\\w%])${escaped}(?!\\w)`, 'i'));
    const before = idx >= 0 ? lower.slice(0, idx) : lower;
    const lastMatch = (src: string): number => {
      const re = new RegExp(src, 'gi');
      let last = -1;
      let m: RegExpExecArray | null;
      while ((m = re.exec(before)) !== null) last = m.index;
      return last;
    };
    const lastAdd = lastMatch(VELA_ADD_VERB.source);
    const lastRem = lastMatch(VELA_REMOVE_VERB.source);
    const op: 'add' | 'remove' = REMOVE_DRAWN_RE.test(before) ? 'remove' :
      lastAdd >= 0 || lastRem >= 0 ? (lastRem > lastAdd ? 'remove' : 'add') : wantsRemove && !wantsAdd ? 'remove' : 'add';
    if (op === 'remove' && entry.id === 'volume') {
      // What stands at the right is the profile. Without "bars", volume means all of it.
      const right = /\bright\b/i.test(lower);
      if (right || !/\bbars?\b/i.test(lower)) {
        return commandPlan(right ? 'Removing the volume profile…' : 'Removing the volume from the chart…', [right ? { type: 'velaIndicator', indicator: 'vpvr', op } : { type: 'chartTool', tool: 'volume', op }], ['Classified → remove volume']);
      }
    }
    const actions: AssistantAction[] =
      op === 'add'
        ? [{ type: 'chartFocus' }, { type: 'velaIndicator', indicator: entry.id, op }]
        : [{ type: 'velaIndicator', indicator: entry.id, op }];

    return commandPlan(
      op === 'add' ? `Adding ${entry.label} to the chart…` : `Removing ${entry.label} from the chart…`,
      actions,
      [`Classified → Vela indicator (${op})`, `Indicator → ${entry.id}`],
    );
  }
  return null;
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
  if (!ANALYSE_VERB_RE.test(text)) return null;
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

/** Asks about what a screen shows, and not for the screen: "what is the volume like on this chart?" names the chart in passing. */
const ASKS_ABOUT_RE = /^\s*(?:and\s+|so\s+|but\s+)?(?:what|why|how|which|when|who|is|are|was|were|does|do|did|has|have)\b/i;

function matchView(text: string): AssistantPlan | null {
  const lower = text.toLowerCase();
  if (ASKS_ABOUT_RE.test(text) && !new RegExp(`\\b${OPEN_VERB}\\b`).test(lower)) return null;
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
