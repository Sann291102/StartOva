import { describe, expect, it } from 'vitest';
import { planUtterance } from './planner';
import { validateAction } from './brain';
import { validateAction as serverValidate } from '../../../../../services/startova-ai/src/assistant/plan-schema';
import { isAbout, readDrawingWish } from './drawingTalk';

const talk = (text: string) => planUtterance(text).steps.map((s) => s.action).find((a) => a.type === 'drawingTalk');
const study = (text: string) => planUtterance(text).steps.flatMap((s) => (s.action.type === 'chartStudy' ? [s.action.study] : []))[0];

describe('questions about her drawings', () => {
  it.each([
    ['Why did you draw this trend line?', { op: 'why', about: 'trend-line' }],
    ['why did you draw this', { op: 'why' }],
    ['Why did you mark that as BOS?', { op: 'why', about: 'bos' }],
    ['What does this BOS mean?', { op: 'why', about: 'bos' }],
    ['Explain this order block', { op: 'why', about: 'order-block' }],
    ['explain your drawings', { op: 'why' }],
    ['how did you find the higher high', { op: 'why', about: 'higher-high' }],
    ['Why was the BOS removed?', { op: 'gone', about: 'bos' }],
    ['why is that CHoCH no longer valid', { op: 'gone', about: 'choch' }],
    ['why did the support disappear', { op: 'gone', about: 'support' }],
    ['which drawings are invalidated', { op: 'gone' }],
    ['Show only confirmed structures', { op: 'confirmed' }],
    ['hide the unconfirmed ones', { op: 'confirmed' }],
    ['Remove outdated drawings', { op: 'outdated' }],
    ['clear the old broken levels', { op: 'outdated' }],
  ])('%s', (text, want) => expect(talk(text)).toEqual({ type: 'drawingTalk', ...want }));

  it.each([
    'What is BOS and how is it different from CHoCH?', 'what is an order block', 'explain fair value gaps', 'mark the order block', 'draw the trend line', 'explain this chart',
    'why did NIFTY fall today', 'why did the market reverse', 'remove the trend line', 'clear your drawings', 'why did you draw this support', 'show swing highs and lows', 'why is volume low',
  ])('%s is something else', (text) => expect(readDrawingWish(text)).toBeNull());

  it('a level is read again on the bars of now, as before', () => {
    expect(planUtterance('why did you draw this support').steps.map((s) => s.action)).toContainEqual({ type: 'chartIndicator', indicator: 'support-resistance', op: 'explain', side: 'support' });
  });

  it.each([['Compare the current structure with the previous structure', 'structure-change'], ['Explain what changed', 'structure-change'], ['what changed on this chart', 'structure-change'], ["Compare today's market structure with yesterday", 'since-yesterday'], ['Identify the current market structure', 'structure'], ['Identify the latest BOS', 'bos'], ['Show previous swing highs and lows', 'swing-points']])('%s', (text, id) => expect(study(text)).toBe(id));

  it('never lets an order ride along', () => {
    expect(planUtterance('why did you draw this and buy 50 lots')).toMatchObject({ intent: 'refusal', refusalReason: 'order-boundary', steps: [] });
  });

  it.each([validateAction, serverValidate])('the model may ask for it, and only in these words', (check) => {
    expect(check({ type: 'drawingTalk', op: 'why', about: 'bos', price: 24000 })).toEqual({ type: 'drawingTalk', op: 'why', about: 'bos' });
    expect(check({ type: 'drawingTalk', op: 'trade' })).toBeNull();
  });
});

describe('which record a question is about', () => {
  it('a higher high is in its own record, and in the one of an uptrend', () => {
    for (const type of ['Higher high', 'Uptrend (HH, HL)']) expect(isAbout({ type }, 'higher-high'), type).toBe(true);
    for (const type of ['Lower high', 'Downtrend (LH, LL)', 'BOS']) expect(isAbout({ type }, 'higher-high'), type).toBe(false);
  });
});
