import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TechnicalsReportView } from './TechnicalsReportView';
import type { TechnicalsReport } from '@/lib/research/technicals';

/**
 * The Research and Trade technicals view (Task 3, 2026-12-22): each value
 * shows its evidence kind, an unavailable value shows its reason instead of a
 * number, and no direction words are added by the screen.
 *
 * The fixture is a server report shape, labelled TEST DATA; no API is stubbed.
 */

const report: TechnicalsReport = {
  symbol: 'TESTSYM',
  market: 'INDIA',
  source: 'TEST DATA',
  interval: '1d',
  status: 'ok',
  generatedAt: '2026-12-22T10:00:00.000Z',
  asOf: '2026-12-21T00:00:00.000Z',
  bars: 120,
  formingBarExcluded: true,
  verified: [
    { id: 'close', label: 'Last close', kind: 'verified', value: 101.5, unit: 'price', method: 'Close of the daily bar.', reading: 'Closed at 101.50.' },
    { id: 'volume', label: 'Volume', kind: 'unavailable', value: null, unit: 'volume', method: 'Volume of the last bar.', reading: null, reason: 'The data source reported no volume for this bar.' },
  ],
  indicators: [
    { id: 'sma-20', label: '20-day average', kind: 'calculated', value: 100, unit: 'price', method: 'Mean of the last 20 daily closes.', reading: 'Close is 1.5% above the 20-day average.' },
    { id: 'sma-200', label: '200-day average', kind: 'unavailable', value: null, unit: 'price', method: 'Mean of the last 200 daily closes.', reading: null, reason: 'Needs 200 complete daily bars; 120 are available.' },
  ],
  observations: [
    { id: 'period-high', label: '120-session high', kind: 'observation', value: 110, unit: 'price', method: 'Highest high.', reading: '110.00 on 2026-11-02.' },
  ],
  supportResistance: { kind: 'observation', method: 'Swings clustered by price.', levels: [{ price: 105, touches: 3, lastTouched: '2026-12-01T00:00:00.000Z', role: 'resistance' }] },
  floorPivots: { kind: 'calculated', method: 'Classic floor pivots.', basedOn: '2026-12-21T00:00:00.000Z', values: { pivot: 101, r1: 102, r2: 103, s1: 100, s2: 99 } },
  series: [
    { t: '2026-12-20T00:00:00.000Z', c: 100, v: 10 },
    { t: '2026-12-21T00:00:00.000Z', c: 101.5, v: 0 },
  ],
  note: 'Descriptive only.',
};

describe('TechnicalsReportView', () => {
  const html = renderToStaticMarkup(<TechnicalsReportView report={report} />);

  it('labels every kind of evidence it shows', () => {
    for (const kind of ['verified', 'calculated', 'observation', 'unavailable']) {
      expect(html).toContain(`data-evidence="${kind}"`);
    }
    expect(html).not.toContain('data-evidence="ai"');
  });

  it('shows the reason, not a number, for an unavailable value', () => {
    expect(html).toContain('Needs 200 complete daily bars; 120 are available.');
    expect(html).toContain('The data source reported no volume for this bar.');
  });

  it('says the forming bar was left out, and adds no direction words', () => {
    expect(html).toContain('its bar is left out');
    expect(html).not.toMatch(/bullish|bearish|\bbuy\b|\bsell\b/i);
  });

  it('renders an unavailable report as an absence with the server reason', () => {
    const out = renderToStaticMarkup(
      <TechnicalsReportView report={{ ...report, status: 'unavailable', reason: 'Only 12 complete daily bars are available; at least 30 are needed.' }} />,
    );
    expect(out).toContain('Only 12 complete daily bars are available');
    expect(out).not.toContain('data-testid="technicals-report"');
  });
});
