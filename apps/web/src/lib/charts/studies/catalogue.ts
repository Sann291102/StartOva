/**
 * What Tara can look for on a chart when somebody asks, and how they ask for it.
 *
 * Only names and words: the finders are in the files beside this one, so the command
 * grammar stays small. A study carries no price, no bar and no setting. The sentence
 * chooses WHAT to look for; the bars on the screen are the only source of WHERE it is.
 *
 * The order counts: the first study whose words match is taken, so the narrower one stands
 * first. The server allows the same ids (`services/startova-ai/src/assistant/plan-schema.ts`);
 * `catalogue.test.ts` compares the two lists.
 */
interface StudyWords {
  /** In the list of what is on the chart. */
  name: string;
  /** In a plan: "Mark the last swing low". */
  label: string;
  /** How people ask for it. */
  ask: RegExp;
}

export const STUDY_WORDS = {
  'replay': { name: 'Replay', label: 'Play the newest bars again', ask: /\bbar by bar\b|\bcandle by candle\b|\breplay\b(?!.*\b(lesson|video)\b)/i },
  'explain': { name: 'Story of the chart', label: 'Explain this chart', ask: /\bexplain\b.*\b(this|the|my)\s+((current|whole|entire|open|full)\s+)?chart\b|\bwalk me through\b.*\bchart\b/i },
  'breakdown': { name: 'Story of the break', label: 'Tell what happened at the break', ask: /\bwhat happened (here|there|on (this|the) chart)\b/i },
  'morning': { name: 'Morning set', label: 'Get the chart ready for today', ask: /\bchart ready\b|\bmorning (set|summary)\b/i },
  'trend-set': { name: 'Trend set', label: 'Apply the trend set', ask: /\btrend set\b/i },
  'range-set': { name: 'Range set', label: 'Apply the range set', ask: /\brange set\b/i },
  'compare-moves': { name: 'Two rallies', label: 'Compare the last two rallies', ask: /\bcompare\b.*\b(these|two|both|last)\b.*\b(rall(y|ies)|moves|rises|legs)\b/i },
  'look-alike': { name: 'Bars that look alike', label: 'Look for bars that look alike', ask: /\b(shape|pattern|this)\b.*\bhappened before\b|\blook(ed|s)? (alike|like this before)\b/i },
  'my-trades': { name: 'My paper trades', label: 'Show my paper trades of today', ask: /\b(show|mark|draw|put|plot)\b.*\bmy\b.*\btrades\b.*\b(chart|today)\b/i },
  'rule-break': { name: 'Rule that was passed', label: 'Mark where a rule was passed', ask: /\b(where|when)\b.*\bbr(eak|oke)\b.*\brules?\b/i },
  'since-yesterday': { name: 'New since yesterday', label: 'Mark what is new since yesterday', ask: /^(?!.*\b(news|portfolio)\b).*\bcompare\b.*\b(structure|chart|today)\b.*\byesterday\b|^(?!.*\b(market|news|portfolio)\b).*\bwhat(’s|'s| is| has)?\b.*\b(changed|new|different)\b.*\bsince yesterday\b/i },
  'regression': { name: 'Regression channel', label: 'Draw a regression channel', ask: /\b(regression|best[- ]fit)\b/i },
  'inverse-head-shoulders': { name: 'Inverse head and shoulders', label: 'Look for an inverse head and shoulders', ask: /\b(inverse|inverted|upside[- ]down)\b.*\b(head|shoulders|one)\b/i },
  'head-shoulders': { name: 'Head and shoulders', label: 'Look for a head and shoulders', ask: /\bhead\s*(and|&|n)?\s*shoulders?\b/i },
  'triple-top': { name: 'Triple top', label: 'Look for a triple top', ask: /\btriple tops?\b|\b(failed|stopped|turned)\b.*\bthree times\b/i },
  'triple-bottom': { name: 'Triple bottom', label: 'Look for a triple bottom', ask: /\btriple bottoms?\b/i },
  'double-top': { name: 'Double top', label: 'Look for a double top', ask: /\bdouble tops?\b/i },
  'double-bottom': { name: 'Double bottom', label: 'Look for a double bottom', ask: /\bdouble bottoms?\b/i },
  'pennant': { name: 'Pennant', label: 'Look for a pennant', ask: /\bpennants?\b|\bsmall triangle\b/i },
  'flag': { name: 'Flag', label: 'Look for a flag', ask: /\b(bull|bear|bullish|bearish) flags?\b|\b(is|mark|draw|show|find|see|any)\b.*\bflags?\b/i },
  'triangle': { name: 'Triangle', label: 'Look for a triangle', ask: /\btriangles?\b|\bprice\b.*\bgetting tight(er)?\b/i },
  'wedge': { name: 'Wedge', label: 'Look for a wedge', ask: /\bwedges?\b/i },
  'channel': { name: 'Channel', label: 'Look for a channel', ask: /^(?!.*\b(support|contact|news|youtube|telegram|whatsapp|tv)\b).*\b(is|mark|draw|show|find|see|any)\b.*\bchannel\b/i },
  'cup': { name: 'Cup and handle', label: 'Look for a cup and handle', ask: /\bcup\b.*\bhandle\b/i },
  'rectangle': { name: 'Box', label: 'Draw a box around the sideways part', ask: /\bbox\b.*\b(sideways|range|part)\b|\brectangles?\b/i },
  'turn-shape': { name: 'Shape of the turn', label: 'Judge the shape of the turn', ask: /\bv\b.*\bround|\bround(ed)?\b.*\b(bottom|top|turn)\b/i },
  'morning-star': { name: 'Morning star', label: 'Look for a morning star', ask: /\bmorning star\b/i },
  'evening-star': { name: 'Evening star', label: 'Look for an evening star', ask: /\bevening star\b/i },
  'shooting-star': { name: 'Shooting star', label: 'Look for a shooting star', ask: /\bshooting star\b/i },
  'hammer': { name: 'Hammer', label: 'Look for a hammer', ask: /\bhammer\b/i },
  'bullish-engulfing': { name: 'Bullish engulfing', label: 'Look for a bullish engulfing', ask: /\bbullish engulf(ing)?\b/i },
  'bearish-engulfing': { name: 'Bearish engulfing', label: 'Look for a bearish engulfing', ask: /\bbearish engulf(ing)?\b/i },
  'engulfing': { name: 'Engulfing', label: 'Look for an engulfing candle', ask: /\bengulf(ing|ed|s)?\b/i },
  'gravestone-doji': { name: 'Gravestone doji', label: 'Look for a gravestone doji', ask: /\bgravestone\b|\bupside[- ]down t\b/i },
  'dragonfly-doji': { name: 'Dragonfly doji', label: 'Look for a dragonfly doji', ask: /\bdragonfly\b|\bt[- ]shape\b/i },
  'doji': { name: 'Doji', label: 'Look for a doji', ask: /\bdojis?\b|\bno body\b/i },
  'white-soldiers': { name: 'Three white soldiers', label: 'Look for three white soldiers', ask: /\bwhite soldiers\b|\bthree (strong )?(greens?|rising|green candles)\b/i },
  'black-crows': { name: 'Three black crows', label: 'Look for three black crows', ask: /\bblack crows\b|\bthree (strong )?(reds?|falling|red candles)\b/i },
  'harami': { name: 'Harami', label: 'Look for a harami', ask: /\bharami\b|\bsmall one inside\b/i },
  'inside-bar': { name: 'Inside bar', label: 'Look for an inside bar', ask: /\binside (bar|candle|day)s?\b/i },
  'outside-bar': { name: 'Outside bar', label: 'Look for an outside bar', ask: /\boutside (bar|candle|day)s?\b|\bbigger than the last\b/i },
  'marubozu': { name: 'Marubozu', label: 'Look for a marubozu', ask: /\bmarubozu\b|\bwithout wicks?\b|\bno wicks?\b/i },
  'tweezer-lows': { name: 'Tweezer lows', label: 'Look for tweezer lows', ask: /\btweezers?\b|\bsame low twice\b/i },
  'this-candle': { name: 'Newest bar', label: 'Explain the newest finished bar', ask: /\b(what|explain|describe)\b.*\b(this|that|the last|the latest) (candle|bar)\b/i },
  'gap-filled': { name: 'Newest gap', label: 'Check if the last gap was filled', ask: /^(?!.*\b(morning|opening|open|overnight)\b).*\b((has|did|is|was)\b.*\b(gap|fvg|imbalance)s?\b.*\b(fill(ed)?|closed)|(gap|fvg)\b.*\bfilled)\b/i },
  'gaps-down': { name: 'Gaps of falls', label: 'Mark the open gaps left by falls', ask: /\b(gaps?|imbalances?|fvgs?)\b.*\b(on|from|during)\b.*\b(way down|falls?|drop|decline)\b/i },
  'swing-points': { name: 'Swing highs and lows', label: 'Mark the important swing highs and lows', ask: /\bprevious\s+swing\s+highs\s+(and|&)\s+(swing\s+)?lows\b|\b(every|all|mark the)\s+swings?(\s+points?)?\b(?!\s+(highs?|lows?)\b(?!.*\b(and|&)\b))|\bswing points\b|^(?!.*\b(last|latest|recent|previous|nearest)\b).*\bswing\s+(highs\s+(and|&)\s+(swing\s+)?lows|lows\s+(and|&)\s+(swing\s+)?highs)\b/i },
  'swing-highs': { name: 'Swing highs', label: 'Mark the important swing highs', ask: /\bswing\s+highs\b(?!\s+(and|&)\s+(swing\s+)?lows?)/i },
  'swing-lows': { name: 'Swing lows', label: 'Mark the important swing lows', ask: /\bswing\s+lows\b(?!\s+(and|&)\s+(swing\s+)?highs?)/i },
  'swing-range': { name: 'Last swing high and low', label: 'Mark the last swing high and low', ask: /\bswing\s+highs?\s+and\s+(swing\s+)?lows?\b|\bswing\s+lows?\s+and\s+(swing\s+)?highs?\b/i },
  'swing-low': { name: 'Last swing low', label: 'Mark the last swing low', ask: /\b(last|latest|recent|previous|nearest)\s+swing\s+low\b/i },
  'swing-high': { name: 'Last swing high', label: 'Mark the last swing high', ask: /\b(last|latest|recent|previous|nearest)\s+swing\s+high\b/i },
  'previous-day': { name: 'High and low of the day before', label: 'Mark the high and low of the day before', ask: /\b(yesterday[’']?s?|previous day[’']?s?|prior day[’']?s?|last day[’']?s?)\s+(range|high|low)\b|\bpdh\b|\bpdl\b/i },
  'day-high': { name: 'High of the day', label: 'Mark the high of the day', ask: /\b(mark|draw|show|plot)\b.*\b(today[’']?s?|day[’']?s?|intraday)\s+high\b|\b(mark|draw|plot)\b.*\bhigh\s+of\s+(the\s+)?(day|today)\b/i },
  'day-low': { name: 'Low of the day', label: 'Mark the low of the day', ask: /\b(mark|draw|show|plot)\b.*\b(today[’']?s?|day[’']?s?|intraday)\s+low\b|\b(mark|draw|plot)\b.*\blow\s+of\s+(the\s+)?(day|today)\b/i },
  'lesson': { name: 'Lesson on support', label: 'Teach support on this chart', ask: /\bteach\b.*\bsupport\b/i },
  'support-check': { name: 'Support check', label: 'Check the support that is drawn', ask: /\b(is|has|did)\b.*\bsupport\b.*\b(still|good|hold(ing)?|held|valid|br(oke|oken|eak))\b/i },
  'resistance-check': { name: 'Resistance check', label: 'Check the resistance that is drawn', ask: /\b(is|has|did)\b.*\bresistance\b.*\b(still|good|hold(ing)?|held|valid|br(oke|oken|eak))\b/i },
  'nearest-support': { name: 'Nearest support', label: 'Mark the nearest support', ask: /\b(nearest|closest|next)\s+support\b/i },
  'nearest-resistance': { name: 'Nearest resistance', label: 'Mark the nearest resistance', ask: /\b(nearest|closest|next)\s+resistance\b/i },
  'average-cross': { name: 'Cross of averages', label: 'Find where two averages crossed', ask: /\b(averages?|emas?|smas?)\b.*\bcross(ed|es|ing)?\b|\bcross(ed|ing)?\b.*\b(averages?|emas?|smas?)\b/i },
  'squeeze': { name: 'Narrowest bands', label: 'Find the narrowest part of the bands', ask: /^(?!.*\bnews\b).*\bsqueeze\b/i },
  'rsi-high': { name: 'RSI above 70', label: 'Mark where RSI was above 70', ask: /\brsi\b.*\b(above|over|past)\s*70\b/i },
  'macd-cross': { name: 'MACD crosses', label: 'Mark where MACD crossed its signal', ask: /\bmacd\b.*\bcross(ed|es|ing)?\b|\bcross(ed|es)?\b.*\bmacd\b/i },
  'trend-strength': { name: 'Slope of the trend', label: 'Measure the strength of the trend', ask: /\bhow strong\b.*\b(trend|move)\b|\bstrength of (the|this) trend\b/i },
  'falling-line': { name: 'Falling trend line', label: 'Join the lower highs', ask: /\b(join|connect)\b.*\b(lower highs|highs)\b|\b(falling|down(ward)?)\s*trend\s?line\b/i },
  'rising-line': { name: 'Rising trend line', label: 'Join the higher lows', ask: /\b(join|connect)\b.*\b(higher lows|lows)\b|\b(rising|up(ward)?)\s*trend\s?line\b/i },
  'trend-line': { name: 'Trend line', label: 'Draw the trend line', ask: /\btrend\s?lines?\b/i },
  'fib-extension': { name: 'Fibonacci extension', label: 'Show the extension levels', ask: /\bextension levels?\b|\bfib\w*\s+extensions?\b|\b(draw|show|mark)\b.*\bextensions\b/i },
  'fibonacci': { name: 'Fibonacci', label: 'Draw Fibonacci on the last move', ask: /\b(fibonacci|fibs?|retracements?)\b/i },
  'round-numbers': { name: 'Round numbers', label: 'Show round numbers', ask: /\bround (numbers?|levels?|figures?)\b/i },
  'measure-fall': { name: 'Size of the fall', label: 'Measure the last fall', ask: /\bhow (big|large|far|much)\b.*\b(fall|drop|decline|sell-?off)\b|\bmeasure\b.*\b(fall|drop|decline)\b/i },
  'measure-rise': { name: 'Size of the rise', label: 'Measure the last rise', ask: /\bhow (big|large|far|much)\b.*\b(rise|rally|climb)\b|\bmeasure\b.*\b(rise|rally|climb|move)\b/i },
  'pitchfork': { name: 'Pitchfork', label: 'Draw a pitchfork', ask: /\bpitchfork\b/i },
  'structure-change': { name: 'Change of the structure', label: 'Compare the structure with the one before', ask: /\bcompare\b.*\bstructures?\b(?!.*\byesterday\b)|\bstructure\b.*\b(changed|different|than before|compared?)\b(?!.*\byesterday\b)|\b(explain|show|tell me|see)\s+(me\s+)?what\s+(has\s+)?changed\b(?!.*\byesterday\b)|\bwhat(’s|'s| has)?\s+changed\b.*\b(chart|structure|here)\b(?!.*\byesterday\b)/i },
  'bos': { name: 'Break of structure', label: 'Find where structure broke', ask: /\bstructure\b.*\bbr(eak|oke|oken)\b|\bbreaks?\s+of\s+structure\b|\bbos\b/i },
  'choch': { name: 'Change of character', label: 'Find where the trend changed', ask: /\btrend\b.*\b(change|changed|turn(ed)?|flip(ped)?)\b|\bchange of character\b|\bchoch\b/i },
  'structure': { name: 'Market structure', label: 'Show the market structure', ask: /\b(market|price|chart|trend) structure\b|\bstructure\b.*\b(here|of (this|the) (chart|market|trend)|on (this|the) chart)\b|\bhigher highs\b|\blower lows\b/i },
  'trading-range': { name: 'Trading range', label: 'Check if price moves sideways', ask: /\b(moving|going|move|trading)\s+sideways\b|\btrading range\b|\bis (it|this|price) (in a )?rang(e|ing)\b|^(?!.*\b(news|stocks?|sectors?|industry|merger)\b).*\b(is|mark|draw|show|find|see|any|identify)\b.*\bconsolidat(ions?|ing)\b/i },
  'failed-retest': { name: 'Failed retest', label: 'Find the retest that failed', ask: /\bwhy\b.*\bfall(en)?\s+again\b|\bfailed retests?\b/i },
  'break-retest': { name: 'Break and retest', label: 'Find the break and its retest', ask: /\b(come|came|go|went) back\b.*\btest\b|\bretest(s|ed)?\b/i },
  'false-breakout': { name: 'Breakout check', label: 'Check if the breakout held', ask: /\b(real|false|fake|failed)\s+break\s?(outs?|downs?)?\b/i },
  'breakout-volume': { name: 'Volume of the break', label: 'Measure the volume of the break', ask: /\bvolume\b.*\bbreak(out|down)?\b|\bbreak(out|down)?\b.*\bvolume\b/i },
  'breakouts': { name: 'Breakouts and breakdowns', label: 'Mark the levels that were broken', ask: /^(?!.*\b(news|portfolio|stocks?|scan(ner)?|screener|watchlist|p&l|pnl|profit|costs?|charges|breakdown of)\b).*\b(breakouts?|break\s?downs?|breaks? (outs?|downs?)|broken (levels?|zones?|supports?|resistances?))\b/i },
  'daily-level': { name: 'Daily high', label: 'Show the daily level on this chart', ask: /\bdaily\s+(level|high)s?\b/i },
  'order-block': { name: 'Order block', label: 'Mark the order block', ask: /\border\s?blocks?\b/i },
  'breaker': { name: 'Breaker block', label: 'Find a zone that changed sides', ask: /\bbreaker\b|\bzones?\b.*\bflip(ped)?\b/i },
  'demand': { name: 'Demand zone', label: 'Mark the demand zone', ask: /\bdemand zones?\b|\b(where|mark|draw|show|remove|clear|hide|delete)\b.*\bdemand\b(?!\s+(for|of|side|notice)\b)/i },
  'supply': { name: 'Supply zone', label: 'Mark the supply zone', ask: /\bsupply zones?\b|\b(where|mark|draw|show|remove|clear|hide|delete)\b.*\bsupply\b(?!\s+(chain|of|side)\b)/i },
  'liquidity': { name: 'Equal highs or lows', label: 'Mark where liquidity may rest', ask: /\bliquidity\b.*\b(rest(ing|s)?|sit(ting|s)?|pools?|where)\b|\bwhere\b.*\bliquidity\b|\bliquidity\s+(zones?|levels?|areas?)\b|\b(mark|draw|plot)\b.*\bliquidity\b(?!\s+(sweep|grab)s?\b)|\bequal (highs|lows)\b/i },
  'sweep': { name: 'Liquidity sweep', label: 'Find the sweep', ask: /\b(liquidity )?sweeps?\b|\bwhat was that (spike|dip|wick)\b|\bstop hunt\b/i },
  'premium-discount': { name: 'Halves of the range', label: 'Show where price is in its range', ask: /\bprice\b.*\b(high|low) or (high|low)\b|\bpremium (and|or) discount\b/i },
  'best-average': { name: 'Average check', label: 'Try two averages on this chart', ask: /\bwhich\s+(moving )?(average|ema|sma)\b/i },
  'divergence-low': { name: 'Divergence at the lows', label: 'Look for divergence at the lows', ask: /\bdivergence\b.*\blows?\b|\bbullish divergence\b/i },
  'divergence-high': { name: 'Divergence at the highs', label: 'Look for divergence at the highs', ask: /\bdivergence\b.*\bhighs?\b|\bbearish divergence\b/i },
  'divergence': { name: 'Divergence', label: 'Look for divergence', ask: /\bdivergences?\b/i },
  'volume-spike': { name: 'Heavy volume', label: 'Find the bar with unusual volume', ask: /\bwhy did (it|price) (jump|spike|move)\b|\bvolume spikes?\b|\b(unusual|heavy|highest) volume (bars?|candles?|here)\b/i },
  'vwap-high': { name: 'VWAP from the high', label: 'Draw VWAP from the last high', ask: /\bvwap\b.*\bfrom\b.*\b(high|top)\b/i },
  'vwap-low': { name: 'VWAP from the low', label: 'Draw VWAP from the last low', ask: /\bvwap\b.*\bfrom\b|\banchor(ed)?\b.*\bvwap\b/i },
  'profile-fall': { name: 'Profile of the last fall', label: 'Profile only the last fall', ask: /\bprofile\b.*\b(only|last|this|that)\b.*\b(fall|drop|decline)\b/i },
  'profile-rise': { name: 'Profile of the last rise', label: 'Profile only the last rise', ask: /\bprofile\b.*\b(only|last|this|that)\b.*\b(rise|rally|climb)\b/i },
  'profile-move': { name: 'Profile of the last move', label: 'Profile only the last move', ask: /\bprofile\b.*\b(only|last|this|that)\b.*\b(fall|rise|move|rally|leg)\b/i },
  'value-area': { name: 'Value area', label: 'Show the value area', ask: /\bvalue area\b/i },
  'cpr': { name: 'CPR', label: 'Draw CPR', ask: /\bcpr\b|\bcentral pivot\b/i },
  'opening-range': { name: 'Opening range', label: 'Mark the first 30 minutes', ask: /\bopening range\b|\bfirst (30|thirty) min(ute)?s?\b|\bfirst half[- ]?hour\b/i },
  'opening-gap-filled': { name: 'Gap of the morning', label: 'Check if the morning gap was filled', ask: /\b(morning|opening|overnight)\b.*\bgap\b.*\bfill(ed)?\b/i },
  'opening-gap': { name: 'Gap at the open', label: 'Measure the gap at the open', ask: /\bhow (big|large)\b.*\bgap\b|\bopened (lower|higher)\b|\bgap (up|down)\b|\b(morning|opening|overnight) gap\b/i },
  'day-parts': { name: 'Parts of the day', label: 'Split the day into its parts', ask: /\bsplit (the|this|my) (day|session)\b|\bfirst(,? middle)?,? and last hours?\b/i },
  'expiry': { name: 'Expiry day', label: 'Mark the expiry day', ask: /^(?!.*\b(chain|contracts?|calls?|puts?|options?|futures?)\b).*\b(which|what|mark|show|when)\b.*\bexpir(y|es)\b/i },
  'open-interest': { name: 'Strikes with most open interest', label: 'Mark the strikes with most open interest', ask: /\bstrikes?\b.*\b(oi|open interest)\b|\b(oi|open interest)\b.*\bstrikes?\b/i },
  'news': { name: 'News on the chart', label: 'Mark the news on the chart', ask: /\b(mark|draw|put|plot)\b.*\b(news|headlines?|announcements?)\b|\bnews\b.*\bon (the|this|my) chart\b/i },
  'circuit': { name: 'Circuit limits', label: 'Show the circuit limits', ask: /\bcircuit(s|\s+limits?|\s+levels?)?\b/i },
} satisfies Record<string, StudyWords>;

export type StudyId = keyof typeof STUDY_WORDS;
export const STUDY_IDS = Object.keys(STUDY_WORDS) as StudyId[];

/** Indicators a study reads. They stay on the chart, because the answer is about them. */
export interface StudyNeed { as: string; type: string; inputs?: Record<string, string | number>; label: string }
const RSI: StudyNeed = { as: 'rsi', type: 'rsi', label: 'RSI' };
const ADX: StudyNeed = { as: 'adx', type: 'average-directional-index', label: 'ADX' };
const BANDS: StudyNeed = { as: 'bands', type: 'bollinger-bands', label: 'Bollinger Bands' };
const ema = (length: number, as = `ema${length}`): StudyNeed => ({ as, type: 'ema', inputs: { length }, label: `EMA ${length}` });
export const STUDY_NEEDS: Partial<Record<StudyId, readonly StudyNeed[]>> = {
  'average-cross': [ema(9, 'fast'), ema(21, 'slow')],
  squeeze: [BANDS],
  'rsi-high': [RSI],
  'macd-cross': [{ as: 'macd', type: 'macd', label: 'MACD' }],
  'trend-strength': [ADX],
  divergence: [RSI],
  'divergence-high': [RSI],
  'divergence-low': [RSI],
  'best-average': [ema(21), ema(50)],
  'trend-set': [ema(20), ema(50), ADX],
  'range-set': [BANDS, RSI],
};

/** What a study has to ask the server for, beside the bars. */
export type StudyFact = 'expiry' | 'strikes' | 'news' | 'fills' | 'rule';
export const STUDY_FACTS: Partial<Record<StudyId, readonly StudyFact[]>> = {
  expiry: ['expiry'],
  'open-interest': ['strikes'],
  news: ['news'],
  'my-trades': ['fills'],
  'rule-break': ['fills', 'rule'],
};

export const isStudyId = (id: unknown): id is StudyId => typeof id === 'string' && Object.hasOwn(STUDY_WORDS, id);

export function studyAskedFor(text: string): StudyId | null {
  return STUDY_IDS.find((id) => STUDY_WORDS[id].ask.test(text)) ?? null;
}
