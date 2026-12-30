import { describe, expect, it } from 'vitest';
import { planUtterance } from './planner';

/**
 * Two sets of requests read the same words: the search and the tools of the chart, and
 * support and resistance. Each sentence here once could go to the other one.
 */
const now = new Date('2026-12-25T04:00:00+05:30');
const last = (text: string) => planUtterance(text, now).steps.at(-1)?.action;

describe('levels are not a search of the chart library', () => {
  it.each(['look for support and resistance', 'search for support and resistance', 'find support levels', 'look for the levels', 'search for resistance', 'find the key levels', 'look for the strong zones'])('%s', (text) =>
    expect(last(text)).toMatchObject({ type: 'chartIndicator', op: 'draw' }));
  it.each([['look for a triangle', 'triangle'], ['look for a trend line', 'trend-line'], ['look for a double top', 'double-top'], ['look for a pitchfork', 'pitchfork'], ['look for swing highs', 'swing-highs']])('%s looks at the bars', (text, study) =>
    expect(last(text)).toEqual({ type: 'chartStudy', study }));
  it.each(['search pitchfork', 'look for the pitchfork tool', 'search for a support and resistance indicator'])('%s searches the library', (text) =>
    expect(last(text)?.type).toBe('chartFind'));
  it.each([['search for volume indicators', 'volume'], ['find momentum indicators', 'momentum'], ['search vwap', 'vwap'], ['which indicators do you have', '']])('%s', (text, words) =>
    expect(last(text)).toEqual({ type: 'chartFind', words }));
});

describe('taking things off', () => {
  it.each([
    ['remove volume', { type: 'chartTool', tool: 'volume', op: 'remove' }],
    ['remove draw volume from right side', { type: 'velaIndicator', indicator: 'vpvr', op: 'remove' }],
    ['remove the fixed range volume profile', { type: 'chartTool', tool: 'fixedrangevp', op: 'remove' }],
    ['I still see it', { type: 'chartTool', tool: 'any', op: 'still' }],
    ['remove resistance', { type: 'chartIndicator', indicator: 'support-resistance', op: 'remove', side: 'resistance' }],
    ['remove support and resistance', { type: 'chartIndicator', indicator: 'support-resistance', op: 'remove' }],
    ['remove all indicators', { type: 'velaIndicator', indicator: 'all', op: 'remove' }],
    ['clear your drawings', { type: 'taraDrawings', op: 'clear' }],
  ])('%s', (text, action) => expect(last(text)).toEqual(action));
  it.each(['remove the trend line', 'remove the order block'])('%s takes her drawing off', (text) =>
    expect(last(text)).toMatchObject({ type: 'chartStudy', op: 'remove' }));
});

describe('one side, and tools beside it', () => {
  it.each([
    ['where is resistance at', 'resistance'], ['where is the support?', 'support'], ['draw resistance', 'resistance'],
  ])('%s', (text, side) => expect(last(text)).toMatchObject({ type: 'chartIndicator', op: 'draw', side }));
  it.each([['anchored vwap from the low', 'anchoredvwap'], ['draw fixed range volume profile', 'fixedrangevp'], ['give me the gann fan tool', 'gannfan']])('%s', (text, tool) =>
    expect(last(text)).toMatchObject({ type: 'chartTool', tool, op: 'draw' }));
  it('an order refuses the whole sentence, with a tool or a level in it', () => {
    for (const text of ['draw resistance and buy 50 lots', 'draw fixed range volume profile then buy 50 lots', 'search vwap then sell 2 lots of nifty']) {
      const plan = planUtterance(text, now);
      expect(plan.intent, text).toBe('refusal');
      expect(plan.steps, text).toEqual([]);
    }
  });
});

describe('several drawings named in one sentence', () => {
  const actions = (text: string) => planUtterance(text, now).steps.map((s) => s.action);
  const study = (id: string) => ({ type: 'chartStudy', study: id });
  const levels = { type: 'chartIndicator', indicator: 'support-resistance', op: 'draw' };
  it.each([
    ['Draw supply and demand zones', [study('supply'), study('demand')]],
    ['Mark the demand and supply zones', [study('demand'), study('supply')]],
    ['Draw trend lines and support and resistance', [study('trend-line'), levels]],
    ['Draw support and resistance and the trend line', [levels, study('trend-line')]],
    ['Mark BOS and CHoCH', [study('bos'), study('choch')]],
    ['Draw order blocks, supply and demand', [study('order-block'), study('supply'), study('demand')]],
  ])('%s', (text, drawn) => expect(actions(text)).toEqual([{ type: 'chartFocus' }, ...drawn]));
  it('goes to the chart that is named once, and draws all of them there', () =>
    expect(actions('Draw supply and demand on RELIANCE on 15m')).toEqual([
      { type: 'selectSymbol', symbol: 'RELIANCE' }, { type: 'navigate', href: '/trade?symbol=RELIANCE' }, { type: 'chartTimeframe', timeframe: '15m' }, study('supply'), study('demand'),
    ]));
  it('takes all of them off', () =>
    expect(actions('Remove the supply and demand zones').filter((a) => a.type === 'chartStudy')).toEqual([{ ...study('supply'), op: 'remove' }, { ...study('demand'), op: 'remove' }]));
  it.each([
    ['Draw support and resistance', levels], ['Show previous swing highs and lows', study('swing-points')], ['Mark the last swing high and low', study('swing-range')], ['Mark swing highs and swing lows', study('swing-points')],
    ['Mark the head and shoulders', study('head-shoulders')], ['Show the cup and handle', study('cup')], ['Show the break and retest', study('break-retest')], ['Mark yesterday’s high and low', study('previous-day')],
  ])('%s is one thing', (text, one) => expect(actions(text).slice(1)).toEqual([expect.objectContaining(one)]));
  it('two charts in one sentence are not mixed up', () => expect(actions('Draw supply on 5m and demand on 15m').filter((a) => a.type === 'chartStudy')).toHaveLength(1));
  it('an order in the list refuses all of it', () => expect(planUtterance('Draw supply and demand and buy 50 lots', now)).toMatchObject({ intent: 'refusal', steps: [] }));
});
