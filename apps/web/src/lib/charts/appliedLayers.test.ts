import { describe, expect, it } from 'vitest';
import type { ChartDrawing } from './drawings';
import { appliedLayerNames, appliedLayers } from './appliedLayers';

/**
 * The panel is only trustworthy if it is wrong in the safe direction.
 *
 * Every test here is really one assertion: the list says what is ON the chart.
 * The cases that matter are the ones where a stored list would drift — an
 * indicator that refused and drew nothing, drawings cleared by tag, a user's
 * own line — so those are the ones written out.
 */

function level(over: Partial<ChartDrawing> = {}): ChartDrawing {
  return {
    id: 'l1',
    kind: 'level',
    tag: 'indicator',
    direction: 'neutral',
    price: 100,
    fromTime: 0,
    ...over,
  } as ChartDrawing;
}

function zone(over: Partial<ChartDrawing> = {}): ChartDrawing {
  return {
    id: 'z1',
    kind: 'zone',
    tag: 'fvg',
    direction: 'bullish',
    top: 101,
    bottom: 99,
    startTime: 0,
    endTime: null,
    ...over,
  } as ChartDrawing;
}

describe('appliedLayers', () => {
  it('is empty when nothing is drawn, including for a refusal that cleared its source', () => {
    expect(appliedLayers([])).toEqual([]);
    expect(appliedLayers(null)).toEqual([]);
    expect(appliedLayers(undefined)).toEqual([]);
  });

  it('names an indicator by its catalogue label, with the imperative verb dropped', () => {
    const layers = appliedLayers([
      level({ id: 'a', source: 'support-resistance', price: 101 }),
      level({ id: 'b', source: 'support-resistance', price: 99 }),
    ]);

    // The catalogue says "Mark support and resistance" — right for a plan
    // preview, wrong for a list of what is already there.
    expect(layers).toEqual([
      {
        key: 'support-resistance',
        label: 'Support and resistance',
        kind: 'indicator',
        count: 2,
      },
    ]);
  });

  it('counts two instances of one indicator separately', () => {
    const layers = appliedLayers([
      level({ id: 'a', source: 'support-resistance@0.25' }),
      level({ id: 'b', source: 'support-resistance@0.4' }),
      level({ id: 'c', source: 'support-resistance@0.4' }),
    ]);

    expect(layers.map((l) => [l.key, l.count])).toEqual([
      ['support-resistance@0.25', 1],
      ['support-resistance@0.4', 2],
    ]);
    // Both still read as the same indicator, because the instance suffix is
    // not part of the catalogue id.
    expect(layers.every((l) => l.label === 'Support and resistance')).toBe(true);
  });

  it('names a detector by its tag', () => {
    expect(appliedLayers([zone(), zone({ id: 'z2' })])).toEqual([
      { key: 'fvg', label: 'Fair value gaps', kind: 'detector', count: 2 },
    ]);
  });

  it("leaves out a line the trader drew themselves", () => {
    // Listing it under "Applied" would invite removing it from a panel that
    // does not own it.
    expect(appliedLayers([zone({ tag: 'user' })])).toEqual([]);
  });

  it('falls back to a readable name when the catalogue has no entry', () => {
    const layers = appliedLayers([level({ source: 'order-flow-delta' })]);
    expect(layers[0]?.label).toBe('Order flow delta');
  });

  it('orders indicators before detectors, each alphabetically', () => {
    const layers = appliedLayers([
      zone(),
      level({ id: 'a', source: 'order-flow-delta' }),
      level({ id: 'b', source: 'support-resistance' }),
    ]);

    expect(layers.map((l) => l.label)).toEqual([
      'Order flow delta',
      'Support and resistance',
      'Fair value gaps',
    ]);
  });

  it('is insensitive to the order the drawings arrive in', () => {
    const a = [level({ id: 'a', source: 'support-resistance' }), zone()];
    const b = [zone(), level({ id: 'a', source: 'support-resistance' })];
    expect(appliedLayers(a)).toEqual(appliedLayers(b));
  });
});

describe('appliedLayerNames', () => {
  it('is just the labels, in the same order', () => {
    expect(appliedLayerNames([level({ source: 'support-resistance' }), zone()])).toEqual([
      'Support and resistance',
      'Fair value gaps',
    ]);
  });

  it('is empty for an empty chart', () => {
    expect(appliedLayerNames([])).toEqual([]);
  });
});
