import { describe, expect, it } from 'vitest';
import {
  BANNED_WORDING,
  REASON_LABEL,
  RECORD_STATE_LABEL,
  assessSide,
  bannedWording,
  headsByKey,
  parseRecordKey,
  planSide,
  recordChecks,
  recordKey,
  type RecordHead,
  type SideContext,
  type SideView,
} from './evidence-record';
import type { SideEvidence, StructureStateKey, Zone } from './structure-engine';

const T0 = Date.UTC(2026, 11, 18, 4, 15); // 09:45 IST
const RV = 'structure-v1';

function ev(key: StructureStateKey, over: Partial<SideEvidence> = {}): SideEvidence {
  const zone = key !== 'no-zone';
  return {
    vwap: true,
    ob: key === 'fresh-untested' ? 'fresh' : key === 'zone-broken' || key === 'no-zone' ? 'none' : 'touched',
    bos: true,
    fvg: 'open',
    sweep: false,
    retest: key === 'fresh-untested' || !zone || key === 'zone-broken' ? 0 : 1,
    state: { key, label: key },
    zoneFormedAt: zone ? T0 : null,
    working: ['VWAP 101.25: last close 102.50 is above it'],
    ...over,
  };
}

function ctx(e: SideEvidence, over: Partial<SideContext> = {}): SideContext {
  return { side: 'bull', evidence: e, opposing: ev('no-zone', { bos: false }), boardRank: 3, boardSize: 25, ...over };
}

function zone(status: Zone['status'], formedAt = T0, kind: Zone['kind'] = 'demand'): Zone {
  return { kind, top: 102, bottom: 101, formedAt, departureEnd: 10, departureAtr: 2, touches: status === 'fresh' ? 0 : 1, status, brokenAt: status === 'broken' ? formedAt + 600_000 : null, touchedAt: [] };
}

const KEY = recordKey('ABC', 'bull', T0, RV);

function head(state: RecordHead['state'], view: SideView, seq = 1, key = KEY): RecordHead {
  const checks = view.kind === 'none' ? recordChecks(ctx(ev('fresh-untested'))) : view.assessment.checks;
  return { recordKey: key, seq, state, checks, zoneId: 'zone-1' };
}

describe('assessSide: engine state to record state', () => {
  it('no active zone with the latest BOS on this side: Watching, shown but not recorded', () => {
    const v = assessSide(ctx(ev('no-zone')));
    expect(v.kind).toBe('derived');
    if (v.kind !== 'derived') return;
    expect(v.assessment.state).toBe('watching');
    expect(v.assessment.reasonCode).toBe('structure_break');
  });

  it('no zone and no BOS: no record', () => {
    expect(assessSide(ctx(ev('no-zone', { bos: false })))).toEqual({ kind: 'none', reason: 'no_structure' });
  });

  it('fresh untested zone: Waiting for retest', () => {
    const v = assessSide(ctx(ev('fresh-untested')));
    expect(v).toMatchObject({ kind: 'zone', zoneFormedAt: T0, assessment: { state: 'waiting_retest', reasonCode: 'zone_formed' } });
  });

  it('first retest in progress: Retest in progress, freshness still passes', () => {
    const v = assessSide(ctx(ev('retest-in-progress')));
    expect(v).toMatchObject({ kind: 'zone', assessment: { state: 'retest_in_progress', reasonCode: 'zone_touched' } });
    if (v.kind !== 'zone') return;
    expect(v.assessment.checks.find((c) => c.key === 'zone_fresh')?.result).toBe('pass');
  });

  it('retested and price away: Watching, "retest held", freshness fails', () => {
    const v = assessSide(ctx(ev('retested')));
    expect(v).toMatchObject({ kind: 'zone', assessment: { state: 'watching', reasonCode: 'retest_held' } });
    if (v.kind !== 'zone') return;
    expect(REASON_LABEL[v.assessment.reasonCode]).toBe('Retest held, zone no longer fresh');
    expect(v.assessment.checks.find((c) => c.key === 'zone_fresh')?.result).toBe('fail');
  });

  it('zone broken this session: Invalidated', () => {
    const v = assessSide(ctx(ev('zone-broken', { bos: false })));
    expect(v).toMatchObject({ kind: 'zone', assessment: { state: 'invalidated', reasonCode: 'zone_broken', moveOn: [], invalidate: [] } });
  });

  it('opposing BOS this session: no record, whatever this side shows', () => {
    for (const k of ['fresh-untested', 'retest-in-progress', 'retested', 'no-zone'] as const) {
      expect(assessSide(ctx(ev(k, { bos: false }), { opposing: ev('no-zone', { bos: true }) }))).toEqual({ kind: 'none', reason: 'opposing_bos' });
    }
  });
});

describe('recordChecks', () => {
  it('returns the ten checks in panel order', () => {
    expect(recordChecks(ctx(ev('fresh-untested'))).map((c) => c.key)).toEqual([
      'board_rank',
      'vwap_side',
      'latest_bos',
      'zone_unbroken',
      'impulse_gap',
      'recent_sweep',
      'zone_fresh',
      'sector_agrees',
      'timeframes_agree',
      'volume_participation',
    ]);
  });

  it('marks what cannot be assessed as not assessed, never as a pass', () => {
    const c = recordChecks(ctx(ev('no-zone', { vwap: null }), { boardRank: undefined }));
    const r = Object.fromEntries(c.map((x) => [x.key, x.result]));
    expect(r).toMatchObject({ board_rank: 'not_assessed', vwap_side: 'not_assessed', zone_fresh: 'not_assessed', sector_agrees: 'not_assessed', timeframes_agree: 'not_assessed' });
  });

  it('board rank fails off the board and VWAP fails on the wrong side', () => {
    const c = recordChecks(ctx(ev('fresh-untested', { vwap: false }), { boardRank: null }));
    expect(c.find((x) => x.key === 'board_rank')?.result).toBe('fail');
    expect(c.find((x) => x.key === 'vwap_side')?.result).toBe('fail');
  });
});

describe('planSide: what gets appended', () => {
  const fresh = assessSide(ctx(ev('fresh-untested')));
  const retest = assessSide(ctx(ev('retest-in-progress')));

  it('opens a record at seq 1 for a new zone', () => {
    const out = planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: fresh, open: null, target: null, zones: [zone('fresh')] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ recordKey: KEY, seq: 1, state: 'waiting_retest', prevState: null, zoneFormedAt: T0 });
  });

  it('writes nothing when a scan repeats with no change', () => {
    const h = head('waiting_retest', fresh);
    expect(planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: fresh, open: h, target: h, zones: [zone('fresh')] })).toEqual([]);
  });

  it('appends the next seq on a state change, carrying the previous state', () => {
    const h = head('waiting_retest', fresh, 4);
    const out = planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: retest, open: h, target: h, zones: [zone('touched')] });
    expect(out).toEqual([expect.objectContaining({ seq: 5, state: 'retest_in_progress', prevState: 'waiting_retest', reasonCode: 'zone_touched', zoneId: 'zone-1' })]);
  });

  it('appends on a check result change alone, with reason checks_changed', () => {
    const h = head('waiting_retest', fresh, 2);
    const flipped = assessSide(ctx(ev('fresh-untested', { vwap: false })));
    const out = planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: flipped, open: h, target: h, zones: [zone('fresh')] });
    expect(out).toEqual([expect.objectContaining({ seq: 3, state: 'waiting_retest', reasonCode: 'checks_changed' })]);
  });

  it('a changed detail with the same results writes nothing (board rank moving inside the board)', () => {
    const h = head('waiting_retest', fresh, 2);
    const moved = assessSide(ctx(ev('fresh-untested'), { boardRank: 9 }));
    expect(planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: moved, open: h, target: h, zones: [zone('fresh')] })).toEqual([]);
  });

  it('zone broken: the open record is invalidated', () => {
    const h = head('retest_in_progress', retest, 3);
    const broken = assessSide(ctx(ev('zone-broken', { bos: false })));
    const out = planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: broken, open: h, target: h, zones: [zone('broken')] });
    expect(out).toEqual([expect.objectContaining({ recordKey: KEY, seq: 4, state: 'invalidated', prevState: 'retest_in_progress', reasonCode: 'zone_broken' })]);
  });

  it('invalidated is terminal: the same zone never reopens', () => {
    const h = head('invalidated', fresh, 4);
    expect(planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: fresh, open: null, target: h, zones: [zone('fresh')] })).toEqual([]);
  });

  it('opposing BOS: the open record is invalidated with opposing_bos and nothing opens', () => {
    const h = head('waiting_retest', fresh, 1);
    const out = planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: { kind: 'none', reason: 'opposing_bos' }, open: h, target: null, zones: [zone('fresh')] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ seq: 2, state: 'invalidated', reasonCode: 'opposing_bos' });
    expect(out[0].checks.find((c) => c.key === 'latest_bos')?.result).toBe('fail');
  });

  it('a newer zone closes the old record (superseded) and opens a new one', () => {
    const later = T0 + 30 * 60_000;
    const h = head('watching', fresh, 2);
    const newer = assessSide(ctx(ev('fresh-untested', { zoneFormedAt: later })));
    const out = planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: newer, open: h, target: null, zones: [zone('fresh', later), zone('touched')] });
    expect(out.map((e) => [e.recordKey, e.seq, e.state, e.reasonCode])).toEqual([
      [KEY, 3, 'invalidated', 'superseded'],
      [recordKey('ABC', 'bull', later, RV), 1, 'waiting_retest', 'zone_formed'],
    ]);
  });

  it('an open record whose zone left the window closes with zone_out_of_window', () => {
    const h = head('watching', fresh, 2);
    const out = planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: { kind: 'none', reason: 'no_structure' }, open: h, target: null, zones: [] });
    expect(out).toEqual([expect.objectContaining({ state: 'invalidated', reasonCode: 'zone_out_of_window' })]);
  });

  it('a derived Watching view (no zone) writes nothing', () => {
    expect(planSide({ symbol: 'ABC', side: 'bull', ruleVersion: RV, view: assessSide(ctx(ev('no-zone'))), open: null, target: null, zones: [] })).toEqual([]);
  });
});

describe('record keys and heads', () => {
  it('round-trips a record key', () => {
    expect(parseRecordKey(KEY)).toEqual({ symbol: 'ABC', side: 'bull', zoneFormedAt: T0, ruleVersion: RV });
    expect(parseRecordKey('nonsense')).toBeNull();
  });

  it('takes the first row per key from rows ordered newest first', () => {
    const heads = headsByKey([
      { recordKey: 'a', seq: 3 },
      { recordKey: 'b', seq: 1 },
      { recordKey: 'a', seq: 2 },
    ]);
    expect([...heads.values()]).toEqual([
      { recordKey: 'a', seq: 3 },
      { recordKey: 'b', seq: 1 },
    ]);
  });
});

describe('wording rules', () => {
  it('flags the banned words and price-shaped numbers', () => {
    for (const bad of ['entry', 'Stop-loss', 'target', 'R:R', 'reward', 'risk per share', 'qty', 'lot size', 'Buy', 'sell', 'go long', 'paper order', 'execute', 'ready', 'qualified', 'opportunity', 'signal', 'confidence', '₹', '1,234.50']) {
      expect(bannedWording(bad), bad).not.toEqual([]);
    }
    for (const ok of ['border', 'already', 'Watching', '09:45 IST', 'Rank 3 of 25', '2 of 7 checks hold']) {
      expect(bannedWording(ok), ok).toEqual([]);
    }
  });

  it('no record text, label or check detail breaks the wording rules', () => {
    const texts: string[] = [...Object.values(RECORD_STATE_LABEL), ...Object.values(REASON_LABEL)];
    const sides = ['bull', 'bear'] as const;
    const keys: StructureStateKey[] = ['fresh-untested', 'retest-in-progress', 'retested', 'zone-broken', 'no-zone'];
    for (const side of sides) {
      for (const k of keys) {
        for (const variant of [{}, { vwap: false, fvg: 'filled' as const, sweep: true, retest: 2 as const }, { vwap: null, fvg: 'none' as const, bos: false }]) {
          for (const boardRank of [1, null, undefined]) {
            const v = assessSide({ side, evidence: ev(k, variant), opposing: ev('no-zone', { bos: false }), boardRank, boardSize: 25 });
            if (v.kind === 'none') continue;
            const a = v.assessment;
            texts.push(a.summary, ...a.moveOn, ...a.invalidate, ...a.checks.flatMap((c) => [c.label, c.detail]));
            const h: RecordHead = { recordKey: recordKey('ABC', side, T0, RV), seq: 1, state: 'waiting_retest', checks: a.checks, zoneId: null };
            for (const view of [{ kind: 'none', reason: 'opposing_bos' } as const, { kind: 'none', reason: 'no_structure' } as const]) {
              for (const zones of [[], [zone('broken', T0, side === 'bull' ? 'demand' : 'supply')], [zone('fresh', T0, side === 'bull' ? 'demand' : 'supply')]]) {
                for (const e of planSide({ symbol: 'ABC', side, ruleVersion: RV, view, open: h, target: null, zones })) texts.push(e.summary, ...e.checks.map((c) => c.detail));
              }
            }
          }
        }
      }
    }
    expect(texts.length).toBeGreaterThan(100);
    const offenders = texts.filter((t) => bannedWording(t).length > 0);
    expect(offenders).toEqual([]);
    expect(BANNED_WORDING.length).toBeGreaterThan(15);
  });
});
