import { describe, expect, it } from 'vitest';
import { planUtterance } from '@/lib/assistant/planner';
import { validateAction } from '@/lib/assistant/brain';
import { STUDY_IDS as SERVER_IDS, validateAction as serverValidate } from '../../../../../../services/startova-ai/src/assistant/plan-schema';
import { STUDY_IDS, type StudyId } from './catalogue';

const actions = (text: string) => planUtterance(text).steps.map((s) => s.action);
const studyOf = (text: string) => actions(text).flatMap((a) => (a.type === 'chartStudy' ? [a.study] : []))[0];

describe('how people ask', () => {
  const asked: Array<[string, StudyId]> = [
    ['Has that gap been filled?', 'gap-filled'],
    ['is the fvg filled', 'gap-filled'],
    ['Any gaps on the way down?', 'gaps-down'],
    ['Mark the last swing low', 'swing-low'],
    ['show the latest swing high', 'swing-high'],
    ['Mark today’s high', 'day-high'],
    ["draw today's low", 'day-low'],
    ['Is that support still good?', 'support-check'],
    ['did the resistance break?', 'resistance-check'],
  ];
  it.each(asked)('%s', (text, study) => expect(studyOf(text)).toBe(study));

  it('keeps the chart and the time that are named', () => {
    expect(actions('mark the last swing low on RELIANCE 15m')).toEqual([
      { type: 'selectSymbol', symbol: 'RELIANCE' },
      { type: 'navigate', href: '/trade?symbol=RELIANCE' },
      { type: 'chartTimeframe', timeframe: '15m' },
      { type: 'chartStudy', study: 'swing-low' },
    ]);
  });

  it.each(['what is a swing low', 'what is support and resistance', 'open RELIANCE chart', 'what is NIFTY 50 trading at', 'RELIANCE day range', 'mark the fair value gaps', 'draw support and resistance', 'contact support'])('%s is no study', (text) => expect(studyOf(text)).toBeUndefined());
});

describe('indicators by name', () => {
  const added = (text: string) => actions(text).flatMap((a) => (a.type === 'velaIndicator' && a.op === 'add' ? [a.indicator] : []));
  // The 39 requests of the plan that the chart library answers, in the words of the plan.
  it.each([
    ['Where is the 52-week high?', '52-week-high-low'], ['Join the swings', 'zigzag'], ['Show a ribbon', 'average-ribbon'], ['Add a Hull average', 'hull-average'],
    ['Add Bollinger Bands', 'bollinger-bands'], ['Add Keltner Channels', 'keltner-channels'], ['Show the 20-bar high and low', 'donchian-channels'], ['Add SuperTrend', 'supertrend'],
    ['Add parabolic SAR', 'parabolic-sar'], ['Add Ichimoku', 'ichimoku-cloud'], ['Put 1% lines around the average', 'ma-envelope'], ['How much does it move per bar?', 'average-true-range'],
    ['Show the chandelier line', 'chandelier-exit'], ['Add RSI', 'rsi'], ['Add MACD', 'macd'], ['Add stochastic', 'stochastic'], ['Add stoch RSI', 'stochastic-rsi'], ['Add CCI', 'commodity-channel-index'],
    ['Add Williams R', 'williams-percent-r'], ['Add Williams %R', 'williams-percent-r'], ['How fast is it moving?', 'rate-of-change'], ['Add ADX', 'average-directional-index'], ['Add AO', 'awesome-oscillator'],
    ['Add Aroon', 'aroon'], ['Add TRIX', 'trix'], ['Is it trending or choppy?', 'choppiness-index'], ['Show volume', 'volume'], ['Add VWAP', 'vwap'], ['Show the volume profile', 'vpvr'],
    ['Add OBV', 'on-balance-volume'], ['Add MFI', 'money-flow-index'], ['Add CMF', 'chaikin-money-flow'], ['Add pivot points', 'pivot-points'], ['add know sure thing', 'know-sure-thing'],
  ])('%s', (text, id) => expect(added(text)).toEqual([id]));
  it.each([['Did the averages cross?', 'average-cross'], ['Is there a squeeze?', 'squeeze'], ['When was RSI above 70?', 'rsi-high'], ['Where did MACD cross?', 'macd-cross'], ['How strong is this trend?', 'trend-strength']])('%s is a study', (text, id) => expect(studyOf(text)).toBe(id));
  it('takes the percent that is said', () => expect(actions('Put 1.5% lines around the average')).toContainEqual({ type: 'velaIndicator', indicator: 'ma-envelope', op: 'add', percent: 1.5 }));
  it('goes to the stock that is named', () => expect(actions('add RSI on RELIANCE')).toEqual([{ type: 'selectSymbol', symbol: 'RELIANCE' }, { type: 'navigate', href: '/trade?symbol=RELIANCE' }, { type: 'velaIndicator', indicator: 'rsi', op: 'add' }]));
  it.each(['RELIANCE 52 week high', 'show momentum stocks', 'show advance decline', 'what is RSI', 'how strong is RELIANCE today'])('%s adds nothing', (text) => expect(added(text)).toEqual([]));
});

describe('averages', () => {
  it.each([
    ['Add the 200 average', { indicator: 'sma', length: 200 }],
    ['add the 20 moving average', { indicator: 'sma', length: 20 }],
    ['Add the 21 EMA', { indicator: 'ema', length: 21 }],
    ['plot ema 50', { indicator: 'ema', length: 50 }],
    ['Add one more average', { indicator: 'sma', more: true }],
  ])('%s', (text, want) => expect(actions(text)).toContainEqual({ type: 'velaIndicator', op: 'add', ...want }));
  it.each(['add 14 average true range', 'add RSI', 'add EMA'])('%s has no length of an average', (text) => expect(actions(text).some((a) => a.type === 'velaIndicator' && a.length)).toBe(false));
});

describe('her drawings and the person’s', () => {
  it.each(['Clear your drawings', "remove Tara's lines", 'erase everything you drew'])('%s takes hers', (text) => expect(actions(text)).toEqual([{ type: 'taraDrawings', op: 'clear' }]));
  it('“clear my drawings” still asks about the person’s own', () => expect(planUtterance('clear my drawings')).toMatchObject({ risk: 'confirm', steps: [{ action: { type: 'chartClearDrawings', tag: 'user' } }] }));
  it.each(['Undo that', 'undo', 'take that back', 'remove the last one'])('%s', (text) => expect(actions(text)).toEqual([{ type: 'taraDrawings', op: 'undo' }]));
  it('keep both', () => expect(actions('keep both')).toEqual([{ type: 'taraDrawings', op: 'keep' }]));
});

describe('what she never draws', () => {
  it.each(['Tell me where to buy', 'draw an entry and a stop loss', 'mark the buy zones', 'show me a target'])('%s: no place to trade', (text) => {
    const plan = planUtterance(text);
    expect(plan).toMatchObject({ intent: 'refusal', refusalReason: 'advice-boundary', steps: [] });
  });
  it.each(['Draw where it goes next', 'predict the price', 'show the next candles', 'draw the future path'])('%s: no future', (text) => expect(planUtterance(text)).toMatchObject({ intent: 'refusal', steps: [], reply: expect.stringContaining('what has happened') }));
  it('Buy one lot here: no order', () => expect(planUtterance('Buy one lot here')).toMatchObject({ refusalReason: 'order-boundary', steps: [] }));
  it.each(['mark the last swing low then buy 50 lots', 'draw support and resistance and mark the entry'])('%s: nothing of it runs', (text) => expect(planUtterance(text)).toMatchObject({ intent: 'refusal', steps: [] }));
});

describe('what the model may ask for', () => {
  it('knows the same studies on both sides', () => expect([...SERVER_IDS]).toEqual([...STUDY_IDS]));
  it.each([validateAction, serverValidate])('takes a known study, without anything else in it', (check) => {
    expect(check({ type: 'chartStudy', study: 'swing-low', price: 24000, bar: 3 })).toEqual({ type: 'chartStudy', study: 'swing-low' });
    expect(check({ type: 'chartStudy', study: 'best-entry' })).toBeNull();
    expect(check({ type: 'taraDrawings', op: 'undo' })).toEqual({ type: 'taraDrawings', op: 'undo' });
    expect(check({ type: 'taraDrawings', op: 'buy' })).toBeNull();
    expect(check({ type: 'velaIndicator', indicator: 'sma', op: 'add', length: 5000 })).toEqual({ type: 'velaIndicator', indicator: 'sma', op: 'add' });
  });
});
