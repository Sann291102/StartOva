import { describe, expect, it } from 'vitest';
import { validateAction } from './brain';
import { readFvgRequest } from './fvgRequest';
import { planUtterance } from './planner';
import { resolveUtterance } from './router';

const few = { count: 4, pick: 'major', exact: false };

describe('how many fair value gaps are asked for', () => {
  it.each([
    ['FVG', few],
    ['draw the FVGs', few],
    ['mark the fair value gaps', few],
    ['draw major FVG', few],
    ['Draw only one latest FVG', { count: 1, pick: 'latest', exact: true }],
    ['draw the latest fvg', { count: 1, pick: 'latest', exact: true }],
    ['show me the latest FVGs', { count: 4, pick: 'latest', exact: true }],
    ['mark an FVG', { count: 1, pick: 'major', exact: true }],
    ['last 3 fvgs', { count: 3, pick: 'latest', exact: true }],
    ['draw only past 10 FVG', { count: 10, pick: 'latest', exact: true }],
    ['draw 7 FVGs', { count: 7, pick: 'major', exact: true }],
    ['draw 3-4 major FVG', { count: 4, pick: 'major', exact: true }],
    ['mark three to four fair value gaps', { count: 4, pick: 'major', exact: true }],
    ['fvgs, only 2', { count: 2, pick: 'major', exact: true }],
    ['fvg max 5 on this chart', { count: 5, pick: 'major', exact: true }],
    ['twenty imbalances', { count: 20, pick: 'major', exact: true }],
    ['draw 20 fvgs', { count: 20, pick: 'major', exact: true }],
    ['all fvgs', { count: 10, pick: 'major', exact: false }],
    ['draw all the fair value gaps', { count: 10, pick: 'major', exact: false }],
    ['more fvg', { count: 10, pick: 'major', exact: false }],
  ])('%s', (text, wanted) => expect(readFvgRequest(text)).toEqual(wanted));

  it.each([
    'draw FVG in NIFTY 25300 CE 29 dec', 'fvg on 15m', 'NIFTY 25300 fvg', 'NIFTY 50 FVG', 'fvg 15 min', 'draw fvg 29 dec', 'on the 15 minute chart draw fvg', 'draw FVG for BANKNIFTY 58000 PE',
  ])('%s: that number is no number of gaps', (text) => expect(readFvgRequest(text)).toEqual(few));

  it.each([['25 fvgs', 25], ['draw twenty five fvgs', 25], ['draw 21 latest FVG', 21], ['mark 100 fair value gaps', 100], ['draw a hundred fvgs', 100], ['fvgs 50', 50]])('%s: too many', (text, tooMany) =>
    expect(readFvgRequest(text)).toEqual({ tooMany }));
});

describe('the plan of a request', () => {
  const now = new Date('2026-12-25T04:00:00+05:30');

  it('carries the number to the chart', () => {
    expect(resolveUtterance('Draw only one latest FVG').actions).toEqual([{ type: 'chartFocus' }, { type: 'chartDetect', detector: 'fvg', request: { count: 1, pick: 'latest', exact: true } }]);
  });

  it('above 20 draws nothing, opens nothing, and says the limit', () => {
    for (const text of ['draw 25 FVGs', 'draw 25 FVGs in NIFTY 25300 CE 29 dec']) {
      const plan = planUtterance(text, now);
      expect(plan.steps, text).toEqual([]);
      expect(plan.reply, text).toBe('I can draw 20 fair value gaps at most. Ask for 20 or fewer.');
    }
  });

  it('says the limit also when it is one part of several', () => {
    const plan = planUtterance('add RSI then draw 25 FVGs', now);
    expect(plan.steps).toEqual([]);
    expect(plan.reply).toContain('20 fair value gaps at most');
  });

  it('keeps the number beside a contract', () => {
    expect(planUtterance('draw 2 FVGs in NIFTY 25300 CE 29 dec', now).steps.map((s) => s.action)).toContainEqual({ type: 'chartDetect', detector: 'fvg', request: { count: 2, pick: 'major', exact: true } });
  });

  it('lets no other source past the limit', () => {
    const ask = (request: unknown) => validateAction({ type: 'chartDetect', detector: 'fvg', request });
    expect(ask({ count: 20, pick: 'latest', exact: true })).toEqual({ type: 'chartDetect', detector: 'fvg', request: { count: 20, pick: 'latest', exact: true } });
    for (const bad of [{ count: 21, pick: 'major', exact: true }, { count: 0, pick: 'major', exact: true }, { count: 2.5, pick: 'major', exact: true }, { count: '5', pick: 'major', exact: true }, { count: 5, pick: 'best', exact: true }, 5, null]) expect(ask(bad)).toBeNull();
  });
});
