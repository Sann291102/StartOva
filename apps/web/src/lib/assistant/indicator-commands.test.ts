import { describe, expect, it } from 'vitest';

/**
 * A note on what these assertions can and cannot catch.
 *
 * Every test here checks the ACTIONS a sentence plans. For three weeks that
 * list read `['navigate', 'chartIndicator']` and was green, while the feature
 * was broken in the browser: the navigate went to a bare `/trade`, the route
 * takes its instrument from `?symbol=`, and so asking for levels on BTCUSDT
 * moved the user to the default NIFTY chart before drawing anything. Each
 * action did what it said; the pair threw away the chart.
 *
 * The replacement is `chartFocus`, which has no href and does nothing when a
 * chart is already up. Asserting it here is still only an assertion about a
 * plan — the fact that matters, that the instrument survives, is checked in
 * the Playwright journey against real bars.
 */
import { resolveUtterance } from './router';
import { planUtterance } from './planner';
import type { AssistantAction } from './types';

/**
 * Routing for the indicator catalogue.
 *
 * Two collisions are pinned here, and both would be silent.
 *
 * The first is the one `detect.test.ts` describes for fair value gaps: command
 * resolution runs before concept questions, so "what is support and
 * resistance" and "draw support and resistance" reach the same matcher
 * carrying the same words. Getting it wrong answers a question by drawing.
 *
 * The second is new and worse, because it reaches beyond the chart. This
 * matcher sits ABOVE `matchNav`, so "levels" matched loosely would take
 * "open learning level 3" away from navigation and draw on a chart instead.
 * The grammar therefore refuses a bare "level" and needs something to qualify
 * it — a subject word, or a drawing verb governing it.
 */

function typesOf(text: string): AssistantAction['type'][] {
  return resolveUtterance(text).actions.map((a) => a.type);
}

function actions(text: string): AssistantAction[] {
  return resolveUtterance(text).actions;
}

describe('indicator commands', () => {
  it.each([
    'support and resistance',
    'draw support and resistance',
    'mark the key levels',
    'show me the resistance',
    'plot s/r',
    'draw the levels',
    'highlight price levels',
  ])('resolves %j to chartFocus + chartIndicator', (text) => {
    expect(typesOf(text)).toEqual(['chartFocus', 'chartIndicator']);
  });

  it('names the catalogue entry and nothing else', () => {
    expect(actions('draw support and resistance')).toContainEqual({
      type: 'chartIndicator',
      indicator: 'support-resistance',
      op: 'draw',
    });
  });

  /**
   * The settings are measured on the loaded bars, against bars they were not
   * measured on. A number lifted out of a sentence is a number nobody
   * measured, so the grammar has nowhere to put one — asserted here because
   * the tempting "improvement" is to start parsing it.
   */
  it('ignores a setting named in the sentence rather than obeying it', () => {
    expect(actions('draw support and resistance at a 0.3% tolerance')).toContainEqual({
      type: 'chartIndicator',
      indicator: 'support-resistance',
      op: 'draw',
    });
  });

  it('takes off the levels and nothing else, one side at a time when one is named', () => {
    const off = { type: 'chartIndicator', indicator: 'support-resistance', op: 'remove' };
    expect(actions('clear the levels')).toEqual([off]);
    expect(actions('remove support and resistance')).toEqual([off]);
    expect(actions('Remove all resistance drawings.')).toEqual([{ ...off, side: 'resistance' }]);
    expect(actions('hide the support zones')).toEqual([{ ...off, side: 'support' }]);
  });

  it.each([
    'what is support and resistance',
    'explain support and resistance',
    'what does resistance mean',
  ])('hands %j back to the concept explainer rather than drawing', (text) => {
    expect(typesOf(text)).not.toContain('chartIndicator');
  });

  it('draws when the chart is named as the subject of the question', () => {
    expect(typesOf('what are the key levels on this chart')).toEqual(['chartFocus', 'chartIndicator']);
  });

  it.each(['open learning', 'go to learning', 'show me the research page'])(
    'leaves %j to navigation',
    (text) => {
      expect(typesOf(text)).not.toContain('chartIndicator');
    },
  );

  /**
   * The worst hijack of the three, because the other meaning of "support" is
   * the one a user reaches for when something is wrong. Drawing levels at
   * someone asking for help is not a near miss.
   */
  it.each([
    'contact support',
    'does StartOva support crypto',
    'how do I reach support',
    'which brokers do you support',
  ])('leaves %j alone — "support" needs a pairing', (text) => {
    expect(typesOf(text)).not.toContain('chartIndicator');
  });

  it('still draws when support is paired or qualified', () => {
    expect(typesOf('support and resistance')).toContain('chartIndicator');
    expect(typesOf('draw the support levels')).toContain('chartIndicator');
    expect(typesOf('mark the support')).toContain('chartIndicator');
  });

  /** The hijack this grammar was tightened to prevent. */
  it('does not claim a bare "level" from navigation', () => {
    expect(typesOf('open learning level 3')).not.toContain('chartIndicator');
  });

  it('is free — drawing on a chart needs no confirmation', () => {
    expect(planUtterance('draw support and resistance').risk).toBe('free');
  });

  it('previews the step in the user\'s terms', () => {
    const plan = planUtterance('draw support and resistance');
    expect(plan.steps.map((step) => step.describe).join(' ')).toMatch(/support and resistance/i);
  });
});

describe('one side of support and resistance', () => {
  it.each([
    ['where is resistance at', 'resistance'], ['where is the support?', 'support'], ['draw support', 'support'], ['mark the resistance', 'resistance'],
    ['draw support and resistance', undefined], ['where are support and resistance', undefined], ['mark the key levels', undefined],
  ])('%s', (text, side) => {
    const action = actions(text).at(-1);
    expect(action).toMatchObject({ type: 'chartIndicator', indicator: 'support-resistance', op: 'draw' });
    expect(action && 'side' in action ? action.side : undefined).toBe(side);
  });

  it('people who help are another support', () => {
    for (const text of ['where is customer support', 'where can I contact support']) expect(typesOf(text), text).not.toContain('chartIndicator');
  });
});
