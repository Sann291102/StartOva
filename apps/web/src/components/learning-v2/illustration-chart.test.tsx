import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { IllustrationChart, chartBounds, layoutMarkerLabels } from './IllustrationChart';
import type { ChartSpec } from '@/lib/learning-v2/types';

/**
 * Learning illustrations (Task 4C). The owner's rule: an illustration is never
 * presented as live market data. Every chart therefore carries a visible
 * "Illustration" label and draws no price axis, whatever the spec contains.
 * The fixture is a synthetic shape like the server's; no API is stubbed.
 */

const chart: ChartSpec = {
  synthetic: true,
  caption: 'Price reacts at a support zone, then breaks resistance',
  candles: [
    { o: 100, h: 104, l: 98, c: 103 },
    { o: 103, h: 106, l: 101, c: 102 },
    { o: 102, h: 103, l: 95, c: 96 },
    { o: 96, h: 101, l: 95.5, c: 100 },
    { o: 100, h: 112, l: 99, c: 111 },
  ],
  annotations: [
    { kind: 'zone', top: 97, bottom: 95, from: 0, to: 4, label: 'Support zone', tone: 'support' },
    { kind: 'level', price: 106, label: 'Resistance', tone: 'resistance' },
    { kind: 'marker', index: 3, label: 'Reaction', position: 'below' },
    { kind: 'marker', index: 99, label: 'Off the chart', position: 'above' },
    { kind: 'span', from: 1, to: 3, label: 'Range' },
  ],
  picks: [
    { index: 2, label: 'A' },
    { index: 4, label: 'B' },
  ],
};

describe('IllustrationChart', () => {
  const html = renderToStaticMarkup(<IllustrationChart chart={chart} note="Synthetic data, drawn to explain the idea." />);

  it('labels itself as an illustration, visibly and for screen readers', () => {
    expect(html).toContain('>Illustration</text>');
    expect(html).toContain('aria-label="Illustration: Price reacts at a support zone, then breaks resistance"');
    expect(html).toContain('data-synthetic="true"');
    expect(html).toContain('Synthetic data, drawn to explain the idea.');
  });

  it('draws no price axis: no candle or level price appears as text', () => {
    const texts = Array.from(html.matchAll(/<text[^>]*>([^<]*)<\/text>/g), (m) => m[1]);
    for (const t of texts) expect(t, t).not.toMatch(/\d/);
  });

  it('draws every candle, both picks and the labelled annotations', () => {
    expect(html.match(/data-candle=/g)).toHaveLength(5);
    expect(html).toContain('data-pick="A"');
    expect(html).toContain('data-pick="B"');
    for (const label of ['Support zone', 'Resistance', 'Reaction', 'Range']) expect(html).toContain(`>${label}</text>`);
  });

  it('skips a marker that points past the last candle rather than inventing one', () => {
    expect(html).not.toContain('Off the chart');
  });

  it('never prints NaN or undefined, even for an empty chart', () => {
    const empty = renderToStaticMarkup(<IllustrationChart chart={{ ...chart, candles: [], annotations: [], picks: [] }} />);
    for (const out of [html, empty]) {
      expect(out).not.toMatch(/NaN|undefined|Infinity/);
    }
  });
});

describe('chartBounds', () => {
  it('covers every candle, zone and level, with padding', () => {
    const b = chartBounds(chart);
    expect(b.min).toBeLessThan(95);
    expect(b.max).toBeGreaterThan(112);
  });
});

describe('layoutMarkerLabels', () => {
  it('keeps far-apart labels on the first row', () => {
    const out = layoutMarkerLabels([
      { x: 100, text: 'Reaction', side: 'above' },
      { x: 400, text: 'Reaction', side: 'above' },
    ]);
    expect(out.map((o) => o.row)).toEqual([0, 0]);
  });

  it('stacks neighbouring labels on the same side into rows', () => {
    const out = layoutMarkerLabels([
      { x: 300, text: 'Closes above', side: 'above' },
      { x: 312, text: 'False breakout', side: 'above' },
      { x: 324, text: 'Back inside', side: 'above' },
    ]);
    expect(new Set(out.map((o) => o.row)).size).toBe(3);
  });

  it('treats the two sides separately', () => {
    const out = layoutMarkerLabels([
      { x: 300, text: 'Above', side: 'above' },
      { x: 300, text: 'Below', side: 'below' },
    ]);
    expect(out.map((o) => o.row)).toEqual([0, 0]);
  });

  it('keeps a long label inside the chart at either edge', () => {
    const [left, right] = layoutMarkerLabels([
      { x: 2, text: 'Breakout: closes above and holds', side: 'above' },
      { x: 638, text: 'Breakout: closes above and holds', side: 'below' },
    ]);
    expect(left.x).toBeGreaterThan(80);
    expect(right.x).toBeLessThan(560);
  });
});

describe('IllustrationChart, historical variant', () => {
  const html = renderToStaticMarkup(<IllustrationChart chart={{ ...chart, synthetic: false }} variant="historical" testId="history-chart" />);

  it('labels real past candles "Historical", never "Illustration"', () => {
    expect(html).toContain('>Historical</text>');
    expect(html).not.toContain('>Illustration</text>');
    expect(html).toContain('data-badge="historical"');
    expect(html).toContain('aria-label="Historical example: ');
    expect(html).toContain('data-synthetic="false"');
  });
});
