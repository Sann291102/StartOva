import { describe, expect, it } from 'vitest';
import { CHART_TOOLS, TARA_TOOLS, searchChart } from '../charts/vela/chartTools';
import { VELA_INDICATOR_ALIASES } from '../charts/vela/chartControl';
import { validateAction } from './brain';
import { planUtterance } from './planner';
import { resolveUtterance } from './router';

const now = new Date('2026-12-25T04:00:00+05:30');
const last = (text: string) => planUtterance(text, now).steps.at(-1)?.action;
const all = [['rsi', 'Relative Strength Index'], ['bollinger-bands', 'Bollinger Bands'], ['vwap', 'VWAP'], ['vpvr', 'Visible Range Volume Profile'], ['volume', 'Volume'], ['momentum', 'Momentum'], ['macd', 'MACD']].map(([type, title]) => ({ type: type!, title: title! }));
const names = (id: string) => VELA_INDICATOR_ALIASES.find((e) => e.id === id)?.aliases ?? [];
const found = (words: string) => searchChart(words, all, CHART_TOOLS, names).map((h) => h.id);

describe('the search of the chart', () => {
  it('finds by name, by short name and by the start of words, best first', () => {
    expect(found('vwap')[0]).toBe('vwap');
    expect(found('vwap')).toContain('anchoredvwap');
    expect(found('bb')[0]).toBe('bollinger-bands');
    expect(found('fixed ran')[0]).toBe('fixedrangevp');
    expect(found('volume prof')).toEqual(expect.arrayContaining(['vpvr', 'fixedrangevp']));
    expect(found('head & sh')[0]).toBe('headshoulders');
  });
  it('knows the groups, and says nothing for nothing', () => {
    expect(found('momentum')).toEqual(expect.arrayContaining(['momentum', 'rsi', 'macd']));
    expect(found('')).toEqual([]);
    expect(found('zzz')).toEqual([]);
  });
});

describe('Tara and the tools of the chart', () => {
  it.each([
    ['draw fixed range volume profile', { type: 'chartTool', tool: 'fixedrangevp', op: 'draw' }],
    ['add a fixed range volume profile for today', { type: 'chartTool', tool: 'fixedrangevp', op: 'draw', from: 'day' }],
    ['add anchored VWAP', { type: 'chartTool', tool: 'anchoredvwap', op: 'draw' }],
    ['anchored vwap from the low', { type: 'chartTool', tool: 'anchoredvwap', op: 'draw', from: 'low' }],
    ['remove the fixed range volume profile', { type: 'chartTool', tool: 'fixedrangevp', op: 'remove' }],
    ['give me the gann fan tool', { type: 'chartTool', tool: 'gannfan', op: 'draw' }],
    ['give me the text tool', { type: 'chartTool', tool: 'text', op: 'draw' }],
    ['search for momentum indicators', { type: 'chartFind', words: 'momentum' }],
    ['search vwap', { type: 'chartFind', words: 'vwap' }],
    ['which indicators do you have', { type: 'chartFind', words: '' }],
    ['add volume profile', { type: 'velaIndicator', indicator: 'vpvr', op: 'add' }],
    ['add vwap', { type: 'velaIndicator', indicator: 'vwap', op: 'add' }],
  ])('%s', (text, action) => expect(last(text)).toEqual(action));

  it.each([
    ['remove volume', { type: 'chartTool', tool: 'volume', op: 'remove' }],
    ['remove draw volume from right side', { type: 'velaIndicator', indicator: 'vpvr', op: 'remove' }],
    ['remove the volume on the right', { type: 'velaIndicator', indicator: 'vpvr', op: 'remove' }],
    ['remove volume profile', { type: 'velaIndicator', indicator: 'vpvr', op: 'remove' }],
    ['remove volume bars', { type: 'velaIndicator', indicator: 'volume', op: 'remove' }],
    ['I still see it', { type: 'chartTool', tool: 'any', op: 'still' }],
    ["it's still there", { type: 'chartTool', tool: 'any', op: 'still' }],
  ])('%s', (text, action) => expect(last(text)).toEqual(action));

  it('draws on the contract that is named', () => {
    const steps = planUtterance('draw fixed range volume profile in NIFTY 25300 CE 29 dec', now).steps.map((s) => s.action);
    expect(steps.map((s) => s.type)).toEqual(['selectSymbol', 'navigate', 'chartTool']);
  });

  it('leaves questions, stocks and pages alone', () => {
    for (const text of ['what is anchored vwap', 'search for RELIANCE', 'open the news page', 'what is an indicator']) expect(resolveUtterance(text, now).actions.some((a) => a.type === 'chartTool' || a.type === 'chartFind'), text).toBe(false);
  });

  it('cannot reach the position tool with its entry, stop and target, by any way', () => {
    expect(TARA_TOOLS.has('position')).toBe(false);
    expect(validateAction({ type: 'chartTool', tool: 'position', op: 'draw' })).toBeNull();
    for (const text of ['use the long/short position tool', 'draw a long position', 'add short position tool']) expect(resolveUtterance(text, now).actions.some((a) => a.type === 'chartTool'), text).toBe(false);
  });

  it('takes only known tools from the language model', () => {
    expect(validateAction({ type: 'chartTool', tool: 'fixedrangevp', op: 'draw', from: 'day' })).toEqual({ type: 'chartTool', tool: 'fixedrangevp', op: 'draw', from: 'day' });
    for (const bad of [{ tool: 'nosuch', op: 'draw' }, { tool: 'fixedrangevp', op: 'still' }, { tool: 'volume', op: 'draw' }]) expect(validateAction({ type: 'chartTool', ...bad })).toBeNull();
  });
});
