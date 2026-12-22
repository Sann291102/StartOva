import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PositioningView } from './OptionsPositioningPanel';
import { compactIndian, sessionDate, signedIndian } from '@/lib/research/options';
import type { OptionsPositioning, PositioningSession } from '@/lib/research/options';

/**
 * Research → Options (Task 3D-2b): stored values render as given, a value the
 * server sends as null renders as unavailable with its reason, the history says
 * how much is stored, and the screen adds no direction words.
 *
 * Fixtures are the server's response shape, labelled TEST DATA; no API is stubbed.
 */

const session = (tradingDate: string, pcrOi: number | null, expiry = '2026-12-29'): PositioningSession => ({
  tradingDate,
  expiry,
  spot: 102,
  pcrOi,
  pcrVolume: null,
  totalCallOi: 700,
  totalPutOi: 450,
  maxPain: 105,
});

function data(history: PositioningSession[], over: Partial<OptionsPositioning['latest']> = {}): OptionsPositioning {
  const last = history[history.length - 1];
  return {
    symbol: 'TESTSYM',
    ruleVersion: 'options-positioning-v1',
    history,
    latest: {
      ...last,
      chainAt: `${last.tradingDate}T10:20:00.000Z`,
      prevCallOi: 530,
      prevPutOi: 420,
      callVolume: 70,
      putVolume: 45,
      maxCallOiStrike: 110,
      maxPutOiStrike: 100,
      strikeCount: 3,
      strikes: [
        { strike: 100, callOi: 100, putOi: 300, callOiChange: 20, putOiChange: 50, callVolume: 10, putVolume: 30 },
        { strike: 105, callOi: 200, putOi: 100, callOiChange: 50, putOiChange: -20, callVolume: 20, putVolume: 10 },
      ],
      ...over,
    },
  };
}

const FORBIDDEN = /\b(bullish|bearish|buy|sell|go long|go short|target|support|resistance)\b/i;

describe('PositioningView', () => {
  it('shows stored values, the session and the series, with call/put changes', () => {
    const html = renderToStaticMarkup(<PositioningView data={data([session('2026-12-22', 0.6429)])} />);
    expect(html).toContain('0.64');
    expect(html).toContain('22 Dec 2026');
    expect(html).toContain('29 Dec 2026');
    expect(html).toContain('+170 on the session');
    expect(html).toContain('data-strike="105"');
    expect(html).toContain('1 session stored');
    expect(html).not.toMatch(FORBIDDEN);
  });

  it('renders null values as unavailable with a reason, never as 0', () => {
    const html = renderToStaticMarkup(
      <PositioningView data={data([session('2026-12-22', null)], { pcrVolume: null, maxPain: null, spot: null, prevCallOi: null, prevPutOi: null })} />,
    );
    expect(html).toContain('Unavailable · no call open interest');
    expect(html).toContain('Unavailable · no call volume');
    expect(html).toContain('Unavailable · no open interest');
    expect(html).toContain('Unavailable · not in the chain');
    expect(html).toContain('no previous-session OI published');
  });

  it('draws the history line from the second stored session and marks a change of series', () => {
    const html = renderToStaticMarkup(
      <PositioningView data={data([session('2026-12-21', 0.7), session('2026-12-22', null), session('2026-12-23', 0.8, '2027-01-05')])} />,
    );
    expect(html).toContain('data-testid="options-history-chart"');
    expect(html).toContain('change of series');
    expect(html).not.toMatch(FORBIDDEN);
  });
});

describe('formatting', () => {
  it('uses Indian units and signs', () => {
    expect(compactIndian(126_453_175)).toBe('12.65 Cr');
    expect(compactIndian(450_000)).toBe('4.50 L');
    expect(compactIndian(12_345)).toBe('12,345');
    expect(signedIndian(-450_000)).toBe('−4.50 L');
    expect(signedIndian(0)).toBe('0');
    expect(sessionDate('2026-12-22')).toBe('22 Dec 2026');
  });
});
