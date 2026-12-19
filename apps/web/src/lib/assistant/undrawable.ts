import { drawableSentence } from '@/lib/charts/catalogue';

/**
 * The things people ask to put on a chart that TradeW cannot put there yet.
 *
 * ── WHY A LEXICON OF THINGS WE CANNOT DO ───────────────────────────────────
 *
 * Everything in here already "worked" before this module, in the worst sense.
 * "Add RSI to the chart" matched no indicator and no detector, fell through
 * the resolver to the view matcher — which claims the word "chart" — and
 * navigated to /trade?view=charts. The user asked for an indicator, was moved
 * to another screen, and got a tick next to it. Every other phrase here
 * resolved to nothing and went to the conversation brain, whose allowlist
 * includes `navigate` and whose failure mode on a request it cannot satisfy
 * is a plausible-looking navigation.
 *
 * So the gap was never silence. It was a confident wrong action, and the only
 * way to close it deterministically is to know the names of the things we
 * cannot do, and say so.
 *
 * ── WHY IT IS KEYED ON NOUNS, NOT VERBS ────────────────────────────────────
 *
 * "Add", "show" and "remove" are the same words the watchlist, the panels and
 * the tabs use. A verb-keyed matcher would swallow "add RELIANCE to my
 * watchlist" and "remove the news panel" and refuse both. The noun is what
 * makes a request a CHART-DRAWING request, so the noun is what is matched.
 *
 * ── WHY IT NAMES WHERE THE THING DOES EXIST ────────────────────────────────
 *
 * RSI and MACD are computed today, in `lib/technicals.ts`, and shown on the
 * Technicals tab. "I don't have RSI" would therefore be false. What is true
 * is narrower and more useful: it cannot be drawn ON the chart. An honest
 * refusal has to be honest in both directions, or it teaches the user the app
 * is less capable than it is.
 */

export interface UndrawableThing {
  /** How it is named back to the user. */
  label: string;
  /** The names it is asked for by. */
  re: RegExp;
  /**
   * Where this already exists, if it does. Appended to the refusal verbatim,
   * so it must name a real surface — checked by `undrawable.test.ts` against
   * nothing, and by a human against the app. Keep it to places that render
   * the thing today.
   */
  elsewhere?: string;
}

/**
 * Order matters only for which label is reported when an utterance names two
 * — the first match wins and the refusal is the same either way.
 *
 * `\b` on both sides throughout. An unanchored "atr" matches "strategy", and
 * an unanchored "poc" matches "epoch".
 */
export const UNDRAWABLE: readonly UndrawableThing[] = [
  {
    label: 'volume profile',
    // "Fixed range volume profile" is the one the brief asked for by name. No
    // TradingView tier we can license ships it either, so it is ours to build.
    re: /\b(?:fixed[-\s]?range\s+)?volume\s+profile\b|\bvpoc\b|\bvolume\s+by\s+price\b/i,
  },
  {
    label: 'demand and supply zones',
    re: /\b(?:demand|supply)\s+(?:and\s+(?:supply|demand)\s+)?zones?\b|\bsupply\s*(?:and|&|\/)\s*demand\b/i,
  },
  {
    label: 'liquidity levels',
    re: /\bliquidity\b/i,
  },
  {
    label: 'order blocks',
    re: /\border\s+blocks?\b|\bob\s+zones?\b/i,
  },
  {
    label: 'RSI',
    re: /\brsi\b|\brelative\s+strength\s+index\b/i,
    elsewhere: "the Technicals tab shows it as a reading",
  },
  {
    label: 'MACD',
    re: /\bmacd\b/i,
    elsewhere: "the Technicals tab shows it as a reading",
  },
  {
    label: 'a moving average',
    re: /\b(?:ema|sma|wma|dema|moving\s+averages?)\b/i,
  },
  {
    label: 'VWAP',
    re: /\bvwap\b/i,
  },
  {
    label: 'Bollinger bands',
    re: /\bbollinger(?:\s+bands?)?\b|\bbbands?\b/i,
  },
  {
    label: 'ATR bands',
    re: /\batr\s+(?:bands?|channels?)\b/i,
  },
  {
    label: 'a supertrend',
    re: /\bsuper\s?trend\b/i,
  },
  {
    label: 'Ichimoku',
    re: /\bichimoku\b|\bkumo\b/i,
  },
  {
    label: 'stochastics',
    re: /\bstochastics?\b|\bstoch\s+(?:rsi|oscillator)\b/i,
    elsewhere: "the Technicals tab shows it as a reading",
  },
  {
    label: 'pivot points',
    re: /\bpivot\s+points?\b|\bcpr\b|\bcentral\s+pivot\s+range\b/i,
  },
  {
    label: 'Fibonacci levels',
    re: /\bfib(?:onacci)?(?:\s+(?:levels?|retracements?|extensions?))?\b/i,
  },
  {
    label: 'trendlines',
    re: /\btrend\s?lines?\b/i,
  },
  {
    label: 'swing highs and lows',
    re: /\bswing\s+(?:highs?|lows?|points?)\b|\bmarket\s+structure\s+(?:points?|breaks?)\b/i,
  },
];

/** The first thing named, or null. */
export function undrawableIn(text: string): UndrawableThing | null {
  return UNDRAWABLE.find((t) => t.re.test(text)) ?? null;
}

/**
 * The sentence.
 *
 * Scoped to DRAWING in every branch — "can't draw X on the chart", never
 * "don't have X" — because for several entries the second would be untrue.
 */
export function cannotDrawReply(thing: UndrawableThing): string {
  const where = thing.elsewhere ? ` It isn't missing entirely — ${thing.elsewhere}.` : '';
  return (
    `I can't draw ${thing.label} on the chart yet.${where} ` +
    `What I can put on a chart today is ${drawableSentence()}.`
  );
}
