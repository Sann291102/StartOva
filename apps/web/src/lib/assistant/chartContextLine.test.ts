import { describe, expect, it } from 'vitest';
import type { ChartContext } from '@/lib/store/workspaceStore';
import { chartContextLine } from './chartContextLine';

/**
 * The line in Tara's panel is the user's only way to check, before they ask
 * for anything, whether she is looking at the chart they are looking at.
 *
 * So the cases that earn tests are the ones where being vague would be a lie:
 * no chart open at all, and a TradingView embed — where she can read the
 * symbol off our own props but cannot see a single bar inside the iframe.
 */

function context(over: Partial<ChartContext> = {}): ChartContext {
  return {
    seriesKey: 'BTCUSDT|15m',
    symbol: 'BTCUSDT',
    venue: 'BINANCE',
    timeframe: '15m',
    surface: 'native',
    dataMode: 'live',
    barCount: 240,
    drawable: true,
    ...over,
  };
}

describe('chartContextLine', () => {
  it('says it is reading none, without claiming the screen has none', () => {
    // Sentinel shows three charts and registers none of them. "No chart open"
    // there would be a false statement about the user's own screen.
    const line = chartContextLine(null, []);
    expect(line).toBe('Not reading a chart right now — open one on Trade or Markets.');
    expect(line).not.toMatch(/no chart (open|on screen)/i);
  });

  it('reads out symbol, venue, timeframe, bars and feed', () => {
    expect(chartContextLine(context(), [])).toBe(
      'BTCUSDT · BINANCE · 15m · 240 bars · live · nothing applied',
    );
  });

  it('names what is applied', () => {
    expect(chartContextLine(context(), ['Support and resistance', 'Fair value gaps'])).toBe(
      'BTCUSDT · BINANCE · 15m · 240 bars · live · Support and resistance, Fair value gaps',
    );
  });

  it('admits it cannot see inside a TradingView embed', () => {
    // The iframe is cross-origin. Reporting a bar count here would be a number
    // we invented, and offering to draw would be a promise we cannot keep.
    const line = chartContextLine(context({ surface: 'embed', barCount: 0, drawable: false }), []);
    expect(line).toBe("BTCUSDT · BINANCE · 15m · TradingView's chart — I can't read or draw on this one");
    expect(line).not.toMatch(/bar/);
  });

  it('distinguishes a chart it can read but not draw on from one it cannot read', () => {
    // An option contract chart: real traded bars for the contract, but the
    // drawing layer beside it is keyed to the underlying series, so a level
    // asked for here would be fitted to bars that are not on screen.
    const line = chartContextLine(
      context({
        seriesKey: 'NIFTY|24500-CE-30 Dec|15m',
        symbol: 'NIFTY 24500 CE',
        venue: 'NSE',
        barCount: 96,
        drawable: false,
      }),
      [],
    );

    expect(line).toBe("NIFTY 24500 CE · NSE · 15m · 96 bars · live · I can read this one but can't draw on it");
    // Not the embed sentence — this chart IS readable, and saying otherwise
    // would be as wrong in the other direction.
    expect(line).not.toContain('TradingView');
    // And never "nothing applied", which reads as an invitation.
    expect(line).not.toContain('applied');
  });

  it('does not list applied names on a chart it cannot draw on', () => {
    // Belt and braces: even handed names, the undrawable branch must not
    // report layers, because they are not on the chart in front of the user.
    const line = chartContextLine(
      context({ drawable: false }),
      ['Support and resistance'],
    );
    expect(line).not.toContain('Support and resistance');
  });

  it('does not claim a venue the catalogue could not supply', () => {
    expect(chartContextLine(context({ venue: null }), [])).toBe(
      'BTCUSDT · 15m · 240 bars · live · nothing applied',
    );
  });

  it('says historical when there is no live tick', () => {
    expect(chartContextLine(context({ dataMode: 'historical' }), [])).toContain('· historical ·');
  });

  it('counts one bar in the singular', () => {
    expect(chartContextLine(context({ barCount: 1 }), [])).toContain('1 bar ·');
    expect(chartContextLine(context({ barCount: 0 }), [])).toContain('0 bars ·');
  });
});
