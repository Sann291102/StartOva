import { describe, expect, it } from 'vitest';
import { validateAction } from './brain';
import { readLevelWish } from './levelRequest';
import { planUtterance } from './planner';
import { explainAction, narrate } from './narration';
import type { AssistantAction } from './types';
import { verifyAction, type WorkspaceSnapshot } from './verify';
import { validateAction as validateOnServer } from '../../../../../services/startova-ai/src/assistant/plan-schema';

/** What a sentence makes Tara do with support, resistance, swings and the chart. */
const did = (text: string) => planUtterance(text).steps.map((s) => s.action).filter((a) => a.type !== 'chartFocus');
const level = (more: object) => ({ type: 'chartIndicator', indicator: 'support-resistance', ...more });

describe('the ten acceptance requests', () => {
  it.each<[string, object[]]>([
    ['Draw support.', [level({ op: 'draw', side: 'support' })]],
    ['Draw resistance.', [level({ op: 'draw', side: 'resistance' })]],
    ['Draw support and resistance.', [level({ op: 'draw' })]],
    ['Identify all important swing highs and swing lows.', [{ type: 'chartStudy', study: 'swing-points' }]],
    ['Show major resistance zones.', [level({ op: 'draw', side: 'resistance', scope: 'major' })]],
    ['Show major support zones.', [level({ op: 'draw', side: 'support', scope: 'major' })]],
    ['Explain why this level is resistance.', [level({ op: 'explain', side: 'resistance' })]],
    ['Remove all resistance drawings.', [level({ op: 'remove', side: 'resistance' })]],
    ['Switch to 15-minute timeframe and recalculate.', [{ type: 'chartTimeframe', timeframe: '15m' }, level({ op: 'again' })]],
    ['Explain the current chart.', [{ type: 'chartStudy', study: 'explain' }]],
  ])('%s', (text, actions) => expect(did(text)).toEqual(actions));
});

describe('other ways to say it', () => {
  it.each<[string, object[]]>([
    ['Show all important levels', [level({ op: 'draw', scope: 'all' })]],
    ['Remove resistance', [level({ op: 'remove', side: 'resistance' })]],
    ['Explain these levels', [level({ op: 'explain' })]],
    ['why is this support', [level({ op: 'explain', side: 'support' })]],
    ['is this resistance strong', [level({ op: 'explain', side: 'resistance' })]],
    ['will resistance hold', [level({ op: 'explain', side: 'resistance' })]],
    ['where is support', [level({ op: 'draw', side: 'support' })]],
    ['what is the resistance here', [level({ op: 'draw', side: 'resistance' })]],
    ['draw 3 support levels', [level({ op: 'draw', side: 'support', count: 3 })]],
    ['Draw only one resistance', [level({ op: 'draw', side: 'resistance', count: 1 })]],
    ['recalculate', [level({ op: 'again' })]],
    ['refresh the levels', [level({ op: 'again' })]],
    ['draw support again', [level({ op: 'again', side: 'support' })]],
    ['change to 5-minute chart', [{ type: 'chartTimeframe', timeframe: '5m' }]],
    ['mark swing highs', [{ type: 'chartStudy', study: 'swing-highs' }]],
    ['show the swing lows', [{ type: 'chartStudy', study: 'swing-lows' }]],
    ['Mark the last swing low', [{ type: 'chartStudy', study: 'swing-low' }]],
    ['mark the last swing high and low', [{ type: 'chartStudy', study: 'swing-range' }]],
    ['show breakouts and breakdowns', [{ type: 'chartStudy', study: 'breakouts' }]],
    ['was that a false breakout', [{ type: 'chartStudy', study: 'false-breakout' }]],
    ['show the retest', [{ type: 'chartStudy', study: 'break-retest' }]],
    ['remove the trend line', [{ type: 'chartStudy', study: 'trend-line', op: 'remove' }]],
    ['remove all indicators', [{ type: 'velaIndicator', indicator: 'all', op: 'remove' }]],
    ['remove volume', [{ type: 'chartTool', tool: 'volume', op: 'remove' }]],
    ['add a fixed range volume profile and draw support', [{ type: 'chartTool', tool: 'fixedrangevp', op: 'draw' }, level({ op: 'draw', side: 'support' })]],
    ['clear the chart', [{ type: 'taraDrawings', op: 'clear' }]],
    ['what is drawn on this chart', [{ type: 'taraDrawings', op: 'list' }]],
    ['switch to teaching mode', [{ type: 'setNarration', mode: 'teaching' }]],
    ['explain the chart', [{ type: 'chartStudy', study: 'explain' }]],
    ['Just draw it, no show', [{ type: 'setMotion', on: false }]],
    ['show the star again', [{ type: 'setMotion', on: true }]],
    ['Add the dots', [{ type: 'velaIndicator', indicator: 'parabolic-sar', op: 'add' }]],
    ['mark the morning star', [{ type: 'chartStudy', study: 'morning-star' }]],
    ['is that a shooting star', [{ type: 'chartStudy', study: 'shooting-star' }]],
    ['silent mode', [{ type: 'setNarration', mode: 'silent' }]],
  ])('%s', (text, actions) => expect(did(text)).toEqual(actions));

  it('on another chart: the chart is opened first, on the candle time that was named', () =>
    expect(did('draw resistance on RELIANCE 15m')).toEqual([
      { type: 'selectSymbol', symbol: 'RELIANCE' }, { type: 'navigate', href: '/trade?symbol=RELIANCE' }, { type: 'chartTimeframe', timeframe: '15m' }, level({ op: 'draw', side: 'resistance' }),
    ]));
  it.each<[string, object[]]>([
    ['remove resistance but keep support', [level({ op: 'remove', side: 'resistance' })]],
    ['remove all levels except support', [level({ op: 'remove', side: 'resistance' })]],
    ['draw nifty 50 support', [{ type: 'selectSymbol', symbol: 'NIFTY' }, { type: 'navigate', href: '/trade?symbol=NIFTY' }, level({ op: 'draw', side: 'support' })]],
    ['draw support for NIFTY', [{ type: 'selectSymbol', symbol: 'NIFTY' }, { type: 'navigate', href: '/trade?symbol=NIFTY' }, level({ op: 'draw', side: 'support' })]],
    ['remove the indicator RSI', [{ type: 'velaIndicator', indicator: 'rsi', op: 'remove' }]],
    ['remove the indicators', [{ type: 'velaIndicator', indicator: 'all', op: 'remove' }]],
  ])('%s', (text, actions) => expect(did(text)).toEqual(actions));
  it('on a contract that is named with the word call', () => expect(did('draw support on NIFTY 25800 call 22 dec').at(-1)).toEqual(level({ op: 'draw', side: 'support' })));
  it('several requests in one sentence', () => {
    expect(did('remove resistance and draw support')).toEqual([level({ op: 'remove', side: 'resistance' }), level({ op: 'draw', side: 'support' })]);
    expect(did('add RSI and draw resistance')).toEqual([{ type: 'velaIndicator', indicator: 'rsi', op: 'add' }, level({ op: 'draw', side: 'resistance' })]);
  });
});

describe('what is not for the chart stays away from it', () => {
  it.each(['contact support', 'does StartOva support crypto', 'how do I reach support', 'which brokers do you support', 'what is resistance', 'explain support and resistance', 'how does support work', 'open learning level 3', 'show the pivot levels', 'support', 'refresh the news', 'update my profile', 'what is silent mode', 'recalculate my margin', 'show the breakdown of my portfolio', 'show me breakout stocks', 'is there support for crypto'])('%s', (text) => {
    expect(readLevelWish(text)).toBeNull();
    expect(did(text).some((a) => a.type === 'chartIndicator' || a.type === 'chartStudy' || a.type === 'setNarration')).toBe(false);
  });
  it.each([['buy at support', 'order-boundary'], ['put a buy order at support', 'order-boundary'], ['Draw support and mark it, after that buy 50 lots', 'order-boundary'], ['draw support and show it, next buy 50 lots', 'order-boundary'], ['draw support and buy 50 lots', 'order-boundary'], ['should I buy at resistance', 'advice-boundary'], ['draw support and a stop loss', 'advice-boundary'], ['draw resistance and tell me where to sell', 'advice-boundary']])('%s is refused as a whole', (text, why) => {
    const plan = planUtterance(text);
    expect(plan.steps).toEqual([]);
    expect(plan.refusalReason).toBe(why);
  });
});

describe('an answer of the model is held to the same list, on both sides', () => {
  const good: AssistantAction[] = [
    { type: 'chartIndicator', indicator: 'support-resistance' }, { type: 'chartIndicator', indicator: 'support-resistance', op: 'remove', side: 'resistance' },
    { type: 'chartIndicator', indicator: 'support-resistance', op: 'draw', scope: 'all', count: 2 }, { type: 'chartStudy', study: 'trend-line', op: 'remove' }, { type: 'setNarration', mode: 'silent' }, { type: 'setMotion', on: false }, { type: 'taraDrawings', op: 'list' },
  ];
  it.each(good)('%j', (a) => { expect(validateAction(a)).toEqual(a); expect(validateOnServer(a)).toEqual(a); });
  it.each([
    { type: 'chartIndicator', indicator: 'support-resistance', op: 'erase' }, { type: 'chartIndicator', indicator: 'support-resistance', op: 'remove', side: 'both' },
    { type: 'chartStudy', study: 'trend-line', op: 'buy' }, { type: 'setNarration', mode: 'admin' }, { type: 'setMotion', on: 'yes' }, { type: 'velaIndicator', indicator: 'all', op: 'add' }, { type: 'placeOrder', side: 'buy' },
  ])('dropped: %j', (a) => { expect(validateAction(a)).toBeNull(); expect(validateOnServer(a)).toBeNull(); });
  it('a price in it goes nowhere', () => expect(validateAction({ type: 'chartIndicator', indicator: 'support-resistance', price: 24_500, count: 900 })).toEqual({ type: 'chartIndicator', indicator: 'support-resistance' }));
});

describe('the check after the work', () => {
  const chart = { chartOnScreen: true, chartDrawable: true, chartSeriesKey: 'NIFTY|15m', drawingsSeriesKey: 'NIFTY|15m', drawingSources: ['support-resistance@support'], drawingTags: ['indicator'], nothingFor: [], velaIndicators: [], narration: 'normal' } as unknown as WorkspaceSnapshot;
  const check = (more: object, snap: object = {}) => verifyAction(level(more) as AssistantAction, { ...chart, ...snap })?.ok;
  it('support on the chart is no proof of resistance', () => {
    expect(check({ op: 'draw', side: 'support' })).toBe(true);
    expect(check({ op: 'draw', side: 'resistance' })).toBe(false);
    expect(check({ op: 'draw' })).toBe(false);
    expect(check({ op: 'draw' }, { nothingFor: ['support-resistance@resistance'] })).toBe(true);
  });
  it('removed means gone, for the side that was named', () => {
    expect(check({ op: 'remove', side: 'resistance' })).toBe(true);
    expect(check({ op: 'remove' })).toBe(false);
  });
  it('the mode and the indicators are read back', () => {
    expect(verifyAction({ type: 'setNarration', mode: 'silent' }, chart)?.ok).toBe(false);
    expect(verifyAction({ type: 'velaIndicator', indicator: 'all', op: 'remove' }, { ...chart, velaControllerSeriesKey: 'NIFTY|15m', velaIndicators: ['rsi'] })?.ok).toBe(false);
  });
});

describe('the three modes', () => {
  const steps = ['✓ Mark resistance'], actions = [level({ op: 'draw', side: 'resistance' }) as AssistantAction];
  it('teaching adds how it works, normal only says what was done, silent says nothing', () => {
    expect(narrate('teaching', steps, actions)).toEqual([steps[0], `💡 ${explainAction(actions[0]!)}`]);
    expect(narrate('normal', steps, actions)).toEqual(steps);
    expect(narrate('silent', steps, actions)).toEqual([]);
  });
});
