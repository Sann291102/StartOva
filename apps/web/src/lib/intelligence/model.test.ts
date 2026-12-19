import { describe, expect, it } from 'vitest';
import {
  exclusionText,
  fmtVolume,
  sectorCaption,
  sessionLabel,
  viewBoard,
  PIPELINE,
  PROPOSED_AGENTS,
  QUOTED_SYMBOLS,
  RAIL_MARKETS,
  STALE_AFTER_MS,
  agentCode,
  coreCounts,
  quoteFreshness,
  sessionPhase,
  triggerLabel,
} from './model';

const NOW = Date.parse('2026-12-21T06:00:00Z'); // Monday 11:30 IST

describe('quoteFreshness', () => {
  it('is missing when there is no quote', () => {
    expect(quoteFreshness(undefined, NOW)).toBe('missing');
  });

  it('labels any non-Dhan source simulated, however fresh', () => {
    expect(quoteFreshness({ source: 'simulated', updatedAt: new Date(NOW).toISOString(), marketStatus: 'open' }, NOW)).toBe('simulated');
  });

  it('is live within the window and stale beyond it while the market is open', () => {
    const fresh = new Date(NOW - 1_000).toISOString();
    const old = new Date(NOW - STALE_AFTER_MS - 1).toISOString();
    expect(quoteFreshness({ source: 'dhan', updatedAt: fresh, marketStatus: 'open' }, NOW)).toBe('live');
    expect(quoteFreshness({ source: 'dhan', updatedAt: old, marketStatus: 'open' }, NOW)).toBe('stale');
  });

  it('is closed, not stale, when the feed says the market is closed', () => {
    const old = new Date(NOW - 3_600_000).toISOString();
    expect(quoteFreshness({ source: 'dhan', updatedAt: old, marketStatus: 'closed' }, NOW)).toBe('closed');
  });

  it('treats an unparseable timestamp as stale', () => {
    expect(quoteFreshness({ source: 'dhan', updatedAt: 'nope', marketStatus: 'open' }, NOW)).toBe('stale');
  });
});

describe('sessionPhase (IST)', () => {
  const at = (iso: string) => sessionPhase(new Date(iso)).id;
  it('maps the NSE windows', () => {
    expect(at('2026-12-21T03:35:00Z')).toBe('pre-open'); // 09:05
    expect(at('2026-12-21T03:45:00Z')).toBe('opening'); // 09:15
    expect(at('2026-12-21T04:30:00Z')).toBe('morning'); // 10:00
    expect(at('2026-12-21T06:00:00Z')).toBe('midday'); // 11:30
    expect(at('2026-12-21T08:00:00Z')).toBe('afternoon'); // 13:30
    expect(at('2026-12-21T09:45:00Z')).toBe('closing'); // 15:15
    expect(at('2026-12-21T10:00:00Z')).toBe('closed'); // 15:30
    expect(at('2026-12-21T02:00:00Z')).toBe('closed'); // 07:30
  });
  it('knows the weekend in IST, not UTC', () => {
    expect(at('2026-12-19T06:00:00Z')).toBe('weekend'); // Saturday
    // Friday 2026-12-18 23:00 UTC is Saturday 04:30 IST.
    expect(at('2026-12-18T23:00:00Z')).toBe('weekend');
  });
});

describe('rail and agent maps', () => {
  it('never requests a quote for a disabled market', () => {
    const disabled = RAIL_MARKETS.filter((m) => m.disabledReason).map((m) => m.symbol);
    expect(disabled.length).toBe(2);
    for (const s of disabled) expect(QUOTED_SYMBOLS).not.toContain(s);
  });

  it('gives every pipeline agent a three-letter code and every proposed code a card', () => {
    for (const stage of PIPELINE) {
      for (const a of stage.agents) expect(agentCode(a)).toMatch(/^[A-Z]{3}$/);
      for (const p of stage.proposed) expect(PROPOSED_AGENTS.some((x) => x.code === p)).toBe(true);
    }
    expect(PIPELINE).toHaveLength(8);
  });

  it('counts running, errors and seen agents', () => {
    expect(
      coreCounts([
        { state: 'running', lastSeen: 'x' },
        { state: 'error', lastSeen: 'x' },
        { state: 'idle', lastSeen: null },
      ]),
    ).toEqual({ built: 3, running: 1, errors: 1, seen24h: 2 });
  });

  it('labels known triggers and passes unknown ones through', () => {
    expect(triggerLabel('watch')).toBe('Market-watch sweep');
    expect(triggerLabel('something-new')).toBe('something-new');
  });
});

describe('strength boards (milestone 2)', () => {
  // TEST DATA: hand-made rows, not real instruments.
  const rows = [
    { rank: 1, symbol: 'AAA', name: 'Alpha Test', changePct: 2, volume: 500, state: { key: 'above-open' } },
    { rank: 2, symbol: 'BBB', name: 'Beta Test', changePct: 4, volume: null, state: { key: 'near-high' } },
    { rank: 3, symbol: 'CCC', name: 'Gamma Test', changePct: 1, volume: 900, state: { key: 'near-high' } },
  ];

  it('keeps the server rank by default and only reorders for other sorts', () => {
    expect(viewBoard(rows, 'bull', { query: '', sort: 'rank', state: 'all' }).map((r) => r.symbol)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(viewBoard(rows, 'bull', { query: '', sort: 'change', state: 'all' }).map((r) => r.symbol)).toEqual(['BBB', 'AAA', 'CCC']);
    expect(viewBoard(rows, 'bear', { query: '', sort: 'change', state: 'all' }).map((r) => r.symbol)).toEqual(['CCC', 'AAA', 'BBB']);
    expect(viewBoard(rows, 'bull', { query: '', sort: 'volume', state: 'all' }).map((r) => r.symbol)).toEqual(['CCC', 'AAA', 'BBB']);
    expect(viewBoard(rows, 'bull', { query: '', sort: 'state', state: 'all' }).map((r) => r.symbol)).toEqual(['BBB', 'CCC', 'AAA']);
  });

  it('filters by state and by symbol or name', () => {
    expect(viewBoard(rows, 'bull', { query: '', sort: 'rank', state: 'near-high' }).map((r) => r.symbol)).toEqual(['BBB', 'CCC']);
    expect(viewBoard(rows, 'bull', { query: 'gamma', sort: 'rank', state: 'all' }).map((r) => r.symbol)).toEqual(['CCC']);
    expect(viewBoard(rows, 'bull', { query: 'zzz', sort: 'rank', state: 'all' })).toEqual([]);
  });

  it('formats volume in Indian units and never invents one', () => {
    expect(fmtVolume(17001851)).toBe('1.70 Cr');
    expect(fmtVolume(526470)).toBe('5.3 L');
    expect(fmtVolume(4200)).toBe('4.2K');
    expect(fmtVolume(null)).toBe('—');
  });

  it('names the session the figures belong to', () => {
    expect(sessionLabel('2026-12-18', true, '2026-12-18')).toBe('Live session');
    expect(sessionLabel('2026-12-18', false, '2026-12-18')).toBe("Today's session · market closed");
    expect(sessionLabel('2026-12-18', false, '2026-12-19')).toBe('Last session · Fri 18 Dec');
  });

  it('explains exclusions and shortens sector names', () => {
    expect(exclusionText({ no_price: 1, legacy_alias: 2 })).toBe('1 without a price · 2 older alias names');
    expect(exclusionText({})).toBeNull();
    expect(sectorCaption('Nifty IT')).toBe('IT');
    expect(sectorCaption('NIFTY PSU Bank')).toBe('PSU Bank');
    expect(sectorCaption('Nifty Bank')).toBe('Bank');
  });
});
