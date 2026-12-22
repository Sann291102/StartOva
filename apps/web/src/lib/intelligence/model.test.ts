import { describe, expect, it } from 'vitest';
import {
  bridgeRailQuote,
  mergeRailQuotes,
  type BridgeQuote,
  CHECK_MARK,
  EVIDENCE_DISCLAIMER,
  RECORD_STEPS,
  preferredSide,
  stateColor,
  tallyText,
  exclusionText,
  picksPerBand,
  structureChips,
  structureLabel,
  structureFunnel,
  rankChangeLabel,
  rankChanges,
  fmtVolume,
  sectorCaption,
  sessionLabel,
  viewBoard,
  PIPELINE,
  PASS_AGENTS,
  PROPOSED_AGENTS,
  QUOTED_SYMBOLS,
  RAIL_MARKETS,
  STALE_AFTER_MS,
  agentCode,
  coreCounts,
  quoteFreshness,
  sessionPhase,
  triggerLabel,
  feedFreshness,
  fmtDuration,
  replaySteps,
  replayViews,
  stageViews,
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

describe('rail quotes: live-feed bridge first, stored quote as the labelled fallback', () => {
  const bridge = (over: Partial<BridgeQuote> = {}): BridgeQuote => ({
    instrumentId: 'i', symbol: 'NIFTY', displayName: 'Nifty 50', ltp: 24000.5, previousClose: 23900, change: 100.5, changePct: 0.42,
    open: 23950, high: 24050, low: 23900, close: 23900, bid: null, ask: null, volume: null, marketStatus: 'open',
    updatedAt: '2026-12-21T04:00:00.000Z', ...over,
  });
  const stored = (symbol: string, source = 'simulated') => ({ symbol, ltp: 1, source });

  it('uses the bridge price, labelled dhan, wherever the bridge has one', () => {
    const m = mergeRailQuotes(['NIFTY', 'SENSEX'], [stored('NIFTY'), stored('SENSEX')], [bridge()]);
    expect(m.get('NIFTY')).toMatchObject({ ltp: 24000.5, source: 'dhan', close: 23900, marketStatus: 'open' });
    expect(m.get('SENSEX')).toMatchObject({ source: 'simulated' });
  });

  it('never turns a missing bridge price into a number, and keeps the stored row instead', () => {
    expect(bridgeRailQuote(bridge({ ltp: null }))).toBeNull();
    expect(bridgeRailQuote(bridge({ updatedAt: null }))).toBeNull();
    const q = bridgeRailQuote(bridge({ open: null, previousClose: null, change: null }))!;
    expect(Number.isNaN(q.open) && Number.isNaN(q.close) && Number.isNaN(q.change)).toBe(true);
    const m = mergeRailQuotes(['NIFTY'], [stored('NIFTY')], [bridge({ ltp: null })]);
    expect(m.get('NIFTY')).toMatchObject({ source: 'simulated' });
  });

  it('ignores symbols the rail does not show, and an unreachable bridge', () => {
    const m = mergeRailQuotes(['NIFTY'], [stored('RELIANCE')], [bridge({ symbol: 'INDIAVIX' })]);
    expect(m.size).toBe(0);
    expect(mergeRailQuotes(['NIFTY'], undefined, null).size).toBe(0);
  });
});

describe('rail and agent maps', () => {
  it('never requests a quote for a disabled market', () => {
    const disabled = RAIL_MARKETS.filter((m) => m.disabledReason).map((m) => m.symbol);
    for (const s of disabled) expect(QUOTED_SYMBOLS).not.toContain(s);
  });

  it('quotes BANKEX and MIDCAP SELECT now that the feed carries them', () => {
    expect(RAIL_MARKETS).toHaveLength(11);
    expect(QUOTED_SYMBOLS).toEqual(expect.arrayContaining(['NIFTY', 'BANKNIFTY', 'SENSEX', 'BANKEX', 'MIDCPNIFTY']));
  });

  it('gives every spine agent a short code, and nothing proposed is left', () => {
    for (const stage of PIPELINE) {
      for (const a of [...stage.left, ...stage.right]) expect(agentCode(a)).toMatch(/^[A-Z]{2,3}$/);
    }
    expect(PIPELINE.map((s) => s.n)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08']);
    expect(PROPOSED_AGENTS).toHaveLength(0);
  });

  it('puts every Intelligence pass agent in the pass set and no Sentinel agent in it', () => {
    for (const a of ['universe-scan', 'sector-strength', 'structure-engine', 'relative-volume', 'zone-detector', 'gap-detector', 'liquidity-sweep', 'timeframe-confirm', 'setup-validator', 'risk-checks', 'decision-synthesis']) {
      expect(PASS_AGENTS.has(a)).toBe(true);
    }
    for (const a of ['options-chain-intelligence', 'orchestrator', 'news-intelligence']) expect(PASS_AGENTS.has(a)).toBe(false);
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

describe('rank change since the previous snapshot', () => {
  const rows = [
    { symbol: 'AAA', rank: 1 },
    { symbol: 'BBB', rank: 2 },
    { symbol: 'CCC', rank: 3 },
  ];

  it('shows nothing on the first snapshot, because no change was observed', () => {
    expect(rankChanges(null, rows).size).toBe(0);
  });

  it('counts places moved, and marks rows that were not on the board', () => {
    const before = new Map([
      ['AAA', 3],
      ['BBB', 2],
    ]);
    const c = rankChanges(before, rows);
    expect(c.get('AAA')).toBe(2);
    expect(c.get('BBB')).toBe(0);
    expect(c.get('CCC')).toBe('new');
    expect([rankChangeLabel(c.get('AAA')), rankChangeLabel(c.get('BBB')), rankChangeLabel(c.get('CCC'))]).toEqual(['▲2', '', 'new']);
    expect(rankChangeLabel(-3)).toBe('▼3');
  });
});

describe('today\'s picks on the breadth distribution', () => {
  const bands = Array.from({ length: 20 }, (_, i) => ({ from: -5 + i * 0.5, to: -5 + (i + 1) * 0.5 }));

  it('marks only the top picks, in the band that counted them, ends included', () => {
    const bull = [
      { rank: 1, changePct: 3.81 },
      { rank: 2, changePct: 9.2 },
      { rank: 6, changePct: 1.1 },
    ];
    const bear = [{ rank: 1, changePct: -0.25 }];
    const per = picksPerBand(bands, [bull, bear]);
    expect(per[17]).toBe(1); // 3.5 to 4.0
    expect(per[19]).toBe(1); // beyond +5 sits in the last band
    expect(per[9]).toBe(1); // -0.5 to 0
    expect(per.reduce((a, b) => a + b, 0)).toBe(3); // rank 6 is not a pick
  });
});

describe('structure label (headline indices)', () => {
  it('says why there is no read instead of a generic "not read yet"', () => {
    expect(structureLabel({ status: 'unavailable', reason: 'scan_off' })).toBe('Structure scan is off on this server');
    expect(structureLabel({ status: 'unavailable', reason: 'candles_unreachable' })).toBe('Candles could not be read for this symbol');
    expect(structureLabel({ status: 'unavailable', reason: 'something_new' })).toBe('Not available');
    expect(structureLabel(undefined)).toBe('No structure read from this server');
  });

  it('shows the state, marked stale when the scan is behind the market', () => {
    expect(structureLabel({ status: 'ok', stale: false, state: { label: 'Zone intact' } })).toBe('Zone intact');
    expect(structureLabel({ status: 'ok', stale: true, state: { label: 'Zone intact' } })).toBe('Zone intact · stale');
  });
});

describe('structure chips (milestone 3)', () => {
  it('shows six dashed chips with the reason when a row has no evidence', () => {
    const chips = structureChips({ status: 'unavailable', reason: 'too_few_candles' });
    expect(chips.map((c) => c.label)).toEqual(['VWAP', 'OB', 'BOS', 'FVG', 'SWP', 'RT']);
    expect(chips.every((c) => c.met === null && c.title === 'Too few closed candles to read structure')).toBe(true);
    expect(structureChips(undefined).every((c) => c.met === null)).toBe(true);
  });

  it('lights each chip from its own evidence', () => {
    const chips = structureChips({ status: 'ok', vwap: null, ob: 'touched', bos: true, fvg: 'filled', sweep: false, retest: 2 });
    expect(chips.map((c) => [c.label, c.met])).toEqual([
      ['VWAP', null],
      ['OB', true],
      ['BOS', true],
      ['FVG', false],
      ['SWP', false],
      ['RT2+', true],
    ]);
  });
});

describe('structure funnel (milestones 3-4)', () => {
  const row = (key: string | null) => ({ structure: key === null ? { status: 'unavailable' } : { status: 'ok', state: { key } } });

  it('counts each row once on its own side', () => {
    const f = structureFunnel({
      bull: { rows: [row('fresh-untested'), row('retest-in-progress'), row(null)] },
      bear: { rows: [row('retested'), row('zone-broken'), row('no-zone'), {}] },
    });
    expect(f).toEqual({ rows: 7, read: 5, activeZone: 3, retesting: 1, broken: 1 });
  });

  it('is null when nothing was read, so no zeros are shown as a finding', () => {
    expect(structureFunnel(null)).toBeNull();
    expect(structureFunnel({ bull: { rows: [row(null)] }, bear: { rows: [] } })).toBeNull();
  });
});

describe('evidence record (milestone 4)', () => {
  it('has the four states in order with the design colours', () => {
    expect(RECORD_STEPS.map((s) => [s.state, s.color])).toEqual([
      ['watching', '#C8D1E6'],
      ['waiting_retest', '#8CEBF3'],
      ['retest_in_progress', '#C9BFFF'],
      ['invalidated', '#FFB27A'],
    ]);
    expect(stateColor('invalidated')).toBe('#FFB27A');
  });

  it('marks check results with a glyph and a label, not colour alone', () => {
    expect(CHECK_MARK.pass).toMatchObject({ glyph: '✓', color: '#7CF0B8' });
    expect(CHECK_MARK.fail).toMatchObject({ glyph: '✕', color: '#FFB27A' });
    expect(CHECK_MARK.not_assessed).toMatchObject({ glyph: '–', color: '#93A0BF' });
  });

  it('counts only assessed checks in the tally', () => {
    expect(tallyText({ pass: 5, assessed: 7, total: 9 })).toBe('5 of 7 assessed checks hold · 2 not assessed');
    expect(tallyText({ pass: 1, assessed: 1, total: 1 })).toBe('1 of 1 assessed check hold');
  });

  it('opens on the side with an open record unless the caller chose one', () => {
    const none = { status: 'none' as const };
    const open = { status: 'record' as const, open: true };
    const closed = { status: 'record' as const, open: false };
    expect(preferredSide({ bull: none, bear: open }, null)).toBe('bear');
    expect(preferredSide({ bull: closed, bear: open }, null)).toBe('bear');
    expect(preferredSide({ bull: closed, bear: none }, null)).toBe('bull');
    expect(preferredSide({ bull: none, bear: none }, null)).toBe('bull');
    expect(preferredSide({ bull: open, bear: none }, 'bear')).toBe('bear');
  });

  it('keeps the disclaimer as specified', () => {
    expect(EVIDENCE_DISCLAIMER).toMatch(/^This record describes price structure\./);
    expect(EVIDENCE_DISCLAIMER).toMatch(/not investment advice\.$/);
  });
});

describe('the core pass view', () => {
  const t = (s: number) => new Date(Date.UTC(2026, 11, 21, 5, 0, s)).toISOString();
  type K = Parameters<typeof stageViews>[0][number]['key'];
  const st = (key: K, a: number | null, b: number | null) => ({ key, startedAt: a === null ? null : t(a), finishedAt: b === null ? null : t(b) });
  const finished = [
    st('market_scan', 0, 1),
    st('market_structure', 1, 40),
    st('zone_detect', 1, 40),
    st('liquidity', 1, 40),
    st('timeframes', 1, 40),
    st('setup', 41, 42),
    st('risk', 42, 42),
    st('decision', 43, 43),
  ];

  it('draws a live pass as done, active and pending from its recorded times', () => {
    const v = stageViews([st('market_scan', 0, 1), st('market_structure', 1, null), st('zone_detect', 1, null)], true);
    expect(v.market_scan).toBe('done');
    expect(v.market_structure).toBe('active');
    expect(v.zone_detect).toBe('active');
    expect(v.decision).toBe('pending');
  });

  it('never calls a stage of a stopped pass done or active', () => {
    const v = stageViews([st('market_scan', 0, 1), st('market_structure', 1, null)], false);
    expect(v.market_scan).toBe('done');
    expect(v.market_structure).toBe('idle');
    expect(v.risk).toBe('idle');
  });

  it('replays stages in the order they ran, stages that started together in one step', () => {
    const steps = replaySteps(finished);
    expect(steps).toEqual([['market_scan'], ['market_structure', 'zone_detect', 'liquidity', 'timeframes'], ['setup'], ['risk'], ['decision']]);
    const mid = replayViews(steps, 1);
    expect(mid.market_scan).toBe('done');
    expect(mid.liquidity).toBe('active');
    expect(mid.setup).toBe('pending');
    const end = replayViews(steps, steps.length);
    expect(Object.values(end).every((x) => x === 'done')).toBe(true);
  });

  it('replays only stages that finished', () => {
    expect(replaySteps([st('market_scan', 0, 1), st('market_structure', 1, null)])).toEqual([['market_scan']]);
  });

  it('formats durations and feed freshness without inventing a value', () => {
    expect(fmtDuration(420)).toBe('420 ms');
    expect(fmtDuration(1100)).toBe('1.1 s');
    expect(fmtDuration(125_000)).toBe('2 min 5 s');
    expect(fmtDuration(null)).toBe('—');
    const now = Date.parse(t(10));
    expect(feedFreshness('live', t(9), now)).toBe('1.0 s');
    expect(feedFreshness('live', null, now)).toBe('—');
    expect(feedFreshness('closed', t(9), now)).toBe('market closed');
    expect(feedFreshness('unreachable', t(9), now)).toBe('unreachable');
  });
});
