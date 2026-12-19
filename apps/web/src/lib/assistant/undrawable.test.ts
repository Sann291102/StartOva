import { describe, expect, it } from 'vitest';
import { resolveCommand } from './commands';
import { UNDRAWABLE, cannotDrawReply, undrawableIn } from './undrawable';
import { drawableNames } from '@/lib/charts/catalogue';

/**
 * What every chart-ish utterance resolves to, pinned as a table.
 *
 * ── WHY THE TABLE, RATHER THAN A TEST PER CASE ─────────────────────────────
 *
 * The defect this phase fixes is not in any one matcher; it is in the ORDER
 * of thirteen of them, each individually correct. "Add RSI to the chart"
 * matched no indicator and no detector, fell to the view matcher — which
 * claims the word "chart" — and navigated. Nothing was broken: a matcher
 * further down simply got there first.
 *
 * A table is the only shape that catches that class of change. Moving a
 * matcher, or widening a regex by one word, shows up here as a row that
 * moved, including the rows nobody was thinking about — which is why the
 * collisions are in the same table as the refusals and not in a section of
 * their own.
 */

const AT = new Date('2026-12-09T00:00:00Z');

/** What happened, in one word, so a row reads as a sentence. */
function outcome(text: string): 'refused' | 'navigated' | 'acted' | 'passed through' {
  const plan = resolveCommand(text, AT);
  if (!plan) return 'passed through';
  if (plan.actions.length === 0) return 'refused';
  if (plan.actions.some((a) => a.type === 'navigate')) return 'navigated';
  return 'acted';
}

describe('a request to draw something we cannot draw', () => {
  /**
   * Every one of these navigated or reached the brain before this phase.
   * "Add RSI to the chart" is the one that navigated outright; the rest
   * resolved to nothing and went to a model whose action vocabulary includes
   * `navigate` and whose failure mode on an unsatisfiable request is a
   * plausible-looking one.
   */
  const REFUSED = [
    'add RSI',
    'add RSI to the chart',
    'add MACD',
    'draw fixed range volume profile',
    'show me the volume profile on this chart',
    'identify demand and supply zones',
    'mark important liquidity levels',
    'mark the levels of liquidity',
    'add a 200 EMA',
    'plot bollinger bands',
    'draw a trendline',
    'mark the swing highs',
    'add VWAP to the chart',
    'plot the pivot points',
    'draw fibonacci retracements',
    'show order blocks',
    'add supertrend',
    'overlay ichimoku',
    'remove the RSI from the chart',
  ];

  for (const text of REFUSED) {
    it(`refuses and stays put: "${text}"`, () => {
      expect(outcome(text)).toBe('refused');
    });
  }

  it('never navigates on any of them — the whole point of the phase', () => {
    for (const text of REFUSED) {
      const plan = resolveCommand(text, AT);
      expect(plan?.actions ?? []).toEqual([]);
    }
  });

  it('marks the answer settled, so the brain cannot overwrite it', () => {
    // Without `final` the utterance goes on for a second opinion, and the
    // second opinion is the navigation this phase exists to prevent.
    const plan = resolveCommand('add RSI to the chart', AT);
    expect(plan?.final).toBe(true);
  });
});

describe('what the refusal says', () => {
  it('names only what the registries can really draw', () => {
    const reply = cannotDrawReply(UNDRAWABLE[0]!);
    for (const name of drawableNames()) {
      expect(reply).toContain(name);
    }
  });

  it('is scoped to drawing, never to having', () => {
    // lib/technicals.ts computes RSI and MACD and the Technicals tab shows
    // them. "I don't have RSI" would be false.
    const rsi = undrawableIn('add RSI')!;
    const reply = cannotDrawReply(rsi);
    expect(reply).toContain("can't draw RSI on the chart");
    expect(reply).not.toMatch(/don't have|do not have|not supported/i);
    expect(reply).toContain('Technicals tab');
  });

  it('does not claim a home for something that has none', () => {
    const vp = undrawableIn('draw the volume profile')!;
    expect(cannotDrawReply(vp)).not.toContain('Technicals tab');
  });
});

describe('what it must not swallow', () => {
  /**
   * The noun lexicon is matched, not the verb, precisely so these survive:
   * "add", "show" and "remove" belong to the watchlist, the panels and the
   * tabs as much as to the chart.
   */
  const UNTOUCHED: Array<[string, ReturnType<typeof outcome>]> = [
    // Still drawn — the two things that really are in the catalogue.
    ['draw support and resistance', 'acted'],
    ['mark the fair value gaps', 'acted'],
    ['clear the levels', 'acted'],
    // Still answered as questions, by concepts.ts.
    ['what is RSI', 'passed through'],
    ['what is a fair value gap', 'passed through'],
    ['what is support and resistance', 'passed through'],
    // Still the help desk, not a drawing instruction. A bare "support" that
    // drew levels at someone asking for help would be the opposite of an
    // answer, which is why LEVELS_SUBJECT_RE is as narrow as it is.
    ['contact support', 'passed through'],
    ['does TradeW support crypto', 'passed through'],
    // Still navigation and panels.
    ['show the chart', 'navigated'],
    ['open RELIANCE chart', 'navigated'],
    ['show indicators', 'navigated'],
    ['show positions', 'navigated'],
    ['remove the news panel', 'acted'],
    // Still a timeframe switch, not a refusal.
    ['change timeframe to 15 minutes', 'acted'],
  ];

  for (const [text, want] of UNTOUCHED) {
    it(`"${text}" → ${want}`, () => {
      expect(outcome(text)).toBe(want);
    });
  }
});

describe('two phrases from the brief that are NOT refusals', () => {
  it('"remove the existing indicator" clears the layer', () => {
    const plan = resolveCommand('remove the existing indicator', AT);
    expect(plan?.actions).toEqual([{ type: 'chartClearDrawings', tag: 'indicator' }]);
  });

  it('"explain the current chart" reads the market instead of navigating', () => {
    const plan = resolveCommand('explain the current chart', AT);
    expect(plan?.actions).toEqual([
      { type: 'analyzeMarket', symbol: null, timeframe: null },
    ]);
  });

  it('but "explain" alone is still a question for concepts.ts', () => {
    // The verb is admitted only alongside a phrase naming the chart on
    // screen. Admitting it generally would turn an explanation into a
    // market read.
    expect(outcome('explain fair value gaps')).not.toBe('acted');
    expect(resolveCommand('explain fair value gaps', AT)?.actions ?? []).toEqual([]);
  });
});

describe('a bare noun is not a request', () => {
  it('needs a drawing verb or the chart as its object', () => {
    // "RSI is overbought" is a remark; "the RSI strategy" is about something
    // else. Refusing those would replace one wrong answer with another.
    expect(undrawableIn('RSI is overbought')).not.toBeNull();
    expect(outcome('RSI is overbought')).toBe('passed through');
    expect(outcome('tell me about the RSI strategy')).toBe('passed through');
  });
});
