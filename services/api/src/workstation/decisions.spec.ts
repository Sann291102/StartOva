import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { AGENT_HEALTH_LABEL, OVERDUE_INTERVALS, agentHealth, agentIdentity, customerText, type AgentRunRow } from './agent-detail';
import {
  DECISION_STAGE_LABEL,
  agentVoteTally,
  decisionCounts,
  gateOf,
  passDecision,
  readPassDecisions,
  sortDecisionRows,
  stageOf,
  toDecisionRow,
  type PassDecision,
} from './decisions';
import { CHECK_KEYS, CHECK_LABEL, GATING_CHECK_KEYS, bannedWording, recordChecks, type CheckKey, type CheckResult, type RecordCheck } from './evidence-record';
import { CHECK_AGENT, PIPELINE_AGENTS, PipelineTally } from './pipeline-run';
import type { SideEvidence } from './structure-engine';
import { WorkstationService } from './workstation.service';

/**
 * PR B: decision intelligence (why a setup sits where it does) and the agent
 * drawer (schedule, health from real runs, report lines, votes). What matters
 * most is what must never happen: a status inferred without a run, another
 * user's report line, an error text, or trade wording.
 */

const ALL_PASS = Object.fromEntries(CHECK_KEYS.map((k) => [k, 'pass'])) as Record<CheckKey, CheckResult>;

function checks(results: Partial<Record<CheckKey, CheckResult>>): RecordCheck[] {
  return CHECK_KEYS.filter((k) => results[k]).map((k) => ({ key: k, label: CHECK_LABEL[k], result: results[k] as CheckResult, detail: `${k} detail` }));
}

function decision(symbol: string, state: PassDecision['state'], over: Partial<Record<CheckKey, CheckResult>> = {}, side: 'bull' | 'bear' = 'bull'): PassDecision {
  return { symbol, side, state, results: { ...ALL_PASS, ...over } };
}

describe('gating checks on a record', () => {
  it('counts the gating checks that hold and names the ones that hold it back, with their agent and reason', () => {
    const g = gateOf(checks({ ...ALL_PASS, zone_fresh: 'fail', zone_unbroken: 'not_assessed', vwap_side: 'fail' }));
    expect(g).toMatchObject({ held: 1, of: 3, allHeld: false });
    expect(g.blocking.map((b) => [b.key, b.agent, b.result])).toEqual([
      ['zone_unbroken', 'zone-detector', 'not_assessed'],
      ['zone_fresh', 'zone-detector', 'fail'],
    ]);
    expect(g.blocking[1].detail).toBe('zone_fresh detail');
    // Board rank stopped gating on 2026-12-22: off the board no longer holds a record back.
    expect(gateOf(checks({ ...ALL_PASS, board_rank: 'fail' })).allHeld).toBe(true);
    // A non-gating check failing never holds a record back.
    expect(gateOf(checks({ ...ALL_PASS, vwap_side: 'fail', sector_agrees: 'fail' })).allHeld).toBe(true);
  });

  it('treats a missing gating check as not assessed, never as holding', () => {
    const g = gateOf(checks({ board_rank: 'pass', latest_bos: 'pass' }));
    expect(g.held).toBe(1);
    expect(g.blocking.map((b) => [b.key, b.result])).toEqual([
      ['zone_unbroken', 'not_assessed'],
      ['zone_fresh', 'not_assessed'],
    ]);
  });

  it('places a setup at stage 06, 07 or 08 exactly as the pass counts it', () => {
    expect(stageOf('waiting_retest', false)).toBe('setup');
    expect(stageOf('retest_in_progress', false)).toBe('setup');
    expect(stageOf('waiting_retest', true)).toBe('risk');
    expect(stageOf('retest_in_progress', true)).toBe('decision');
  });

  it('labels every check the way recordChecks does', () => {
    const e: SideEvidence = { vwap: true, ob: 'fresh', bos: true, fvg: 'open', sweep: false, retest: 0, state: { key: 'fresh-untested', label: 'x' }, zoneFormedAt: 1, working: [] };
    const built = recordChecks({ side: 'bull', evidence: e, opposing: { ...e, bos: false }, boardRank: 1, boardSize: 25 });
    expect(Object.fromEntries(built.map((c) => [c.key, c.label]))).toEqual(CHECK_LABEL);
  });
});

describe('decisions of a pass', () => {
  it('keeps the same setups and stage counts as the pass tally', () => {
    const t = new PipelineTally(0);
    const ready = decision('AAA', 'retest_in_progress');
    const waiting = decision('BBB', 'waiting_retest');
    const held = decision('CCC', 'retest_in_progress', { zone_fresh: 'fail' });
    for (const d of [ready, waiting, held]) {
      const gating = GATING_CHECK_KEYS.every((k) => d.results[k] === 'pass');
      t.addSetup(d.state, gating, passDecision(d.symbol, d.side, d.state, checks(d.results)));
    }
    const rows = t.decisions.map((d) => toDecisionRow(d));
    const counts = decisionCounts(rows);
    const stages = Object.fromEntries(t.stages().map((s) => [s.key, s.count]));
    expect([counts.setups, counts.risk, counts.ready]).toEqual([stages.setup, stages.risk, stages.decision]);
    expect([counts.setups, counts.risk, counts.ready]).toEqual([3, 2, 1]);
    expect(counts.heldBackBy).toEqual([{ key: 'zone_fresh', label: 'Zone fresh', count: 1 }]);
  });

  it('stores check results only: no detail text, prices or zone ids', () => {
    const d = passDecision('ABC', 'bear', 'waiting_retest', [
      ...checks(ALL_PASS),
      { key: 'zone_id' as CheckKey, label: 'x', result: 'pass', detail: 'zone 101.25' },
    ]);
    expect(Object.keys(d)).toEqual(['symbol', 'side', 'state', 'results']);
    expect(Object.keys(d.results)).toEqual([...CHECK_KEYS]);
    expect(JSON.stringify(d)).not.toMatch(/\d\.\d{2}/);
  });

  it('reads stored JSON defensively and never guesses', () => {
    expect(readPassDecisions(null)).toBeNull();
    expect(readPassDecisions({})).toBeNull();
    const read = readPassDecisions([
      { symbol: 'M&M', side: 'bull', state: 'waiting_retest', results: { board_rank: 'pass', zone_fresh: 'maybe', junk: 'pass' } },
      { symbol: 'lower', side: 'bull', state: 'waiting_retest', results: {} },
      { symbol: 'ABC', side: 'up', state: 'waiting_retest', results: {} },
      { symbol: 'ABC', side: 'bear', state: 'invalidated', results: {} },
      'junk',
    ]);
    expect(read).toEqual([{ symbol: 'M&M', side: 'bull', state: 'waiting_retest', results: { board_rank: 'pass' } }]);
  });

  it('sorts the furthest along first and counts votes per voting agent', () => {
    const rows = sortDecisionRows([
      toDecisionRow(decision('ZZZ', 'waiting_retest', { zone_fresh: 'fail', sector_agrees: 'not_assessed' })),
      toDecisionRow(decision('BBB', 'waiting_retest')),
      toDecisionRow(decision('AAA', 'retest_in_progress'), 'Banks'),
    ]);
    expect(rows.map((r) => [r.symbol, r.stage])).toEqual([
      ['AAA', 'decision'],
      ['BBB', 'risk'],
      ['ZZZ', 'setup'],
    ]);
    expect(rows[0].sector).toBe('Banks');
    expect(rows[2].votes).toEqual({ agree: 8, disagree: 1, abstain: 1 });
    expect(rows[2].gate).toEqual({ held: 2, of: 3, blocking: [{ key: 'zone_fresh', label: 'Zone fresh', agent: 'zone-detector', result: 'fail' }] });
  });

  it('tallies one agent across the pass, and has no tally for an agent that casts no check', () => {
    const ds = [decision('A', 'waiting_retest'), decision('B', 'waiting_retest', { zone_fresh: 'fail' }), decision('C', 'waiting_retest', { zone_unbroken: 'not_assessed' })];
    const zone = agentVoteTally('zone-detector', ds);
    expect(zone).toMatchObject({ setups: 3, agree: 4, disagree: 1, abstain: 1 });
    expect(zone?.byCheck.map((c) => [c.check, c.gating, c.agree, c.disagree, c.abstain])).toEqual([
      ['zone_unbroken', true, 2, 0, 1],
      ['zone_fresh', true, 2, 1, 0],
    ]);
    expect(agentVoteTally('risk-checks', ds)).toBeNull();
    // Every voting agent is a pipeline agent.
    for (const a of new Set(Object.values(CHECK_AGENT))) expect(PIPELINE_AGENTS).toContain(a);
  });

  it('uses no trade wording in any label', () => {
    const texts = [...Object.values(DECISION_STAGE_LABEL), ...Object.values(CHECK_LABEL), ...Object.values(AGENT_HEALTH_LABEL)];
    for (const t of texts) expect(bannedWording(t), t).toEqual([]);
  });
});

describe('agent health from its own runs', () => {
  const NOW = Date.parse('2026-12-21T06:00:00Z');
  const runAt = (minAgo: number, status = 'ok', durationMs: number | null = 1000, error = false): AgentRunRow => ({
    status,
    error,
    startedAt: new Date(NOW - minAgo * 60_000),
    finishedAt: status === 'running' ? null : new Date(NOW - minAgo * 60_000 + 1000),
    durationMs,
  });

  it('is quiet with no run, whatever its schedule says', () => {
    expect(agentHealth([], 300_000, true, NOW)).toMatchObject({ status: 'quiet', runs24h: 0, lastRunAt: null, medianMs: null });
  });

  it('is failing when its newest finished run failed, and counts the failures', () => {
    const h = agentHealth([runAt(1, 'running'), runAt(6, 'error', 500), runAt(11, 'ok', 2000, true), runAt(16)], 300_000, true, NOW);
    expect(h).toMatchObject({ status: 'failing', runs24h: 4, ok24h: 1, failed24h: 2, running: 1 });
    expect(h.lastOkAt).toBe(new Date(NOW - 16 * 60_000 + 1000).toISOString());
    expect(h.medianMs).toBe(1000);
  });

  it('is overdue only after three missed intervals while its session is open', () => {
    const old = [runAt(5 * OVERDUE_INTERVALS + 1)];
    expect(agentHealth(old, 300_000, true, NOW).status).toBe('overdue');
    expect(agentHealth(old, 300_000, false, NOW).status).toBe('reporting');
    expect(agentHealth(old, null, true, NOW).status).toBe('reporting');
    expect(agentHealth([runAt(14)], 300_000, true, NOW).status).toBe('reporting');
  });
});

describe('agent identity a customer may read', () => {
  it('keeps plain text and drops trade wording, env names and internal routes', () => {
    expect(customerText('Each Intelligence pipeline pass')).toBe('Each Intelligence pipeline pass');
    expect(customerText('setup candidates with entry, stop, target')).toBeNull();
    expect(customerText('only when AUTONOMOUS_ENGINE_ENABLED=true')).toBeNull();
    expect(customerText('Each /observe or /execution/evaluate pass')).toBeNull();
    expect(customerText(null)).toBeNull();
  });

  it('gives every pipeline agent its five-minute schedule, bound to the session', () => {
    for (const a of PIPELINE_AGENTS) {
      const id = agentIdentity('intelligence', a);
      expect(id?.schedule).toMatchObject({ cadenceMs: 300_000, sessionBound: true });
      expect(id?.schedule.trigger).toBeTruthy();
    }
    expect(agentIdentity('intelligence', 'no-such-agent')).toBeNull();
  });

  it('does not bind an agent that runs when asked to the session: it runs whenever it is asked', () => {
    const id = agentIdentity('sentinel', 'market-intelligence');
    expect(id?.schedule).toMatchObject({ cadenceMs: null, sessionBound: false });
  });
});

// ------------------------------------------------------------------ service

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

type Line = { runId: string; system: string; agent: string; state: string; detail: string | null; createdAt: Date };
type RunRow = { runId: string; system: string; userId: string | null; agentsRan: string[]; status: string; error: string | null; startedAt: Date; finishedAt: Date | null; durationMs: number | null };
type PassRow = { runId: string; status: string; candleAt: Date | null; finishedAt: Date | null; startedAt: Date; decisions: unknown };

function stub(lines: Line[], runs: RunRow[], passes: PassRow[], sectors: Array<{ symbol: string; sector: string }> = []): PrismaService {
  const visible = (where: any, r: RunRow) => !where.OR || where.OR.some((c: any) => (c.userId === null ? r.userId === null : r.userId === c.userId));
  return {
    agentRun: {
      findMany: async ({ where, take }: any) =>
        runs
          .filter((r) => (where.runId ? where.runId.in.includes(r.runId) && visible(where, r) : true))
          .filter((r) => (where.system ? r.system === where.system : true))
          .filter((r) => (where.agentsRan ? r.agentsRan.includes(where.agentsRan.has) : true))
          .filter((r) => (where.startedAt ? r.startedAt >= where.startedAt.gte : true))
          .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
          .slice(0, take ?? runs.length),
    },
    agentActivity: {
      findMany: async ({ where, take }: any) =>
        lines
          .filter((l) => l.system === where.system && l.agent === where.agent && l.createdAt >= where.createdAt.gte)
          .filter((l) => l.detail !== null && l.state !== where.state.not)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, take),
    },
    intelligenceRun: {
      findFirst: async ({ where }: any) =>
        passes
          .filter((p) => p.status === where.status && (where.decisions ? p.decisions !== null : true))
          .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null,
    },
    stockSector: {
      findMany: async ({ where }: any) => sectors.filter((s) => where.symbol.in.includes(s.symbol)),
    },
  } as unknown as PrismaService;
}

const NOW = Date.now();
const run = (runId: string, over: Partial<RunRow> = {}): RunRow => ({
  runId,
  system: 'intelligence',
  userId: null,
  agentsRan: ['zone-detector'],
  status: 'ok',
  error: null,
  startedAt: new Date(NOW - 60_000),
  finishedAt: new Date(NOW - 30_000),
  durationMs: 30_000,
  ...over,
});

describe('WorkstationService.agentDetail', () => {
  it('404s an agent that is not on the roster', async () => {
    const svc = new WorkstationService(stub([], [], []));
    await expect(svc.agentDetail(ME, 'intelligence', 'no-such-agent')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.agentDetail(ME, 'sentinel', 'zone-detector')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('shows report lines from market-wide and own runs only, never an error line', async () => {
    const lines: Line[] = [
      { runId: 'theirs', system: 'sentinel', agent: 'emotion', state: 'done', detail: 'OTHER USER: tilt after 3 losses', createdAt: new Date(NOW - 1000) },
      { runId: 'mine', system: 'sentinel', agent: 'emotion', state: 'done', detail: 'my own pass', createdAt: new Date(NOW - 2000) },
      { runId: 'market', system: 'sentinel', agent: 'emotion', state: 'thinking', detail: 'market-wide pass', createdAt: new Date(NOW - 3000) },
      { runId: 'market', system: 'sentinel', agent: 'emotion', state: 'error', detail: "Can't reach database server at db-internal:5432", createdAt: new Date(NOW - 500) },
    ];
    const runs = [run('theirs', { system: 'sentinel', userId: OTHER, agentsRan: ['emotion'] }), run('mine', { system: 'sentinel', userId: ME, agentsRan: ['emotion'] }), run('market', { system: 'sentinel', agentsRan: ['emotion'] })];
    const d = await new WorkstationService(stub(lines, runs, [])).agentDetail(ME, 'sentinel', 'emotion', NOW);
    expect(d.findings.map((f) => [f.detail, f.state])).toEqual([
      ['my own pass', 'done'],
      ['market-wide pass', 'working'],
    ]);
    const body = JSON.stringify(d);
    expect(body).not.toContain('OTHER USER');
    expect(body).not.toContain('db-internal');
    // Health counts are platform totals, from runs.
    expect(d.health.runs24h).toBe(3);
    expect(d.votes).toBeNull();
    expect(d.schedule.trigger).toBeNull(); // the catalog's trigger names internal routes
  });

  it('gives a pipeline agent its votes across the last finished pass that recorded them', async () => {
    const passes: PassRow[] = [
      { runId: 'running', status: 'running', candleAt: null, finishedAt: null, startedAt: new Date(NOW - 1000), decisions: null },
      { runId: 'p2', status: 'ok', candleAt: new Date(NOW - 600_000), finishedAt: new Date(NOW - 240_000), startedAt: new Date(NOW - 300_000), decisions: [decision('AAA', 'waiting_retest', { zone_fresh: 'fail' }), decision('BBB', 'retest_in_progress')] },
      { runId: 'p1', status: 'ok', candleAt: null, finishedAt: null, startedAt: new Date(NOW - 900_000), decisions: [] },
    ];
    const d = await new WorkstationService(stub([], [run('p2')], passes)).agentDetail(ME, 'intelligence', 'zone-detector', NOW);
    expect(d.votes).toMatchObject({ setups: 2, agree: 3, disagree: 1, abstain: 0, pass: { runId: 'p2' } });
    expect(d.schedule.cadenceMs).toBe(300_000);
    expect(d.health.status).not.toBe('quiet');
    expect(d.health.ok24h).toBe(1);
  });
});

describe('WorkstationService.decisions', () => {
  it('says when there is no finished pass, or the last one predates the list', async () => {
    expect(await new WorkstationService(stub([], [], [])).decisions()).toMatchObject({ status: 'no_pass', rows: [] });
    const old: PassRow = { runId: 'old', status: 'ok', candleAt: null, finishedAt: new Date(), startedAt: new Date(), decisions: null };
    expect(await new WorkstationService(stub([], [], [old])).decisions()).toMatchObject({ status: 'not_recorded', pass: { runId: 'old' }, counts: null, rows: [] });
  });

  it('lists the last finished pass with sectors and counts, and no price-shaped text', async () => {
    const pass: PassRow = {
      runId: 'p',
      status: 'ok',
      candleAt: new Date(NOW - 600_000),
      finishedAt: new Date(NOW - 240_000),
      startedAt: new Date(NOW - 300_000),
      decisions: [decision('BBB', 'waiting_retest', { latest_bos: 'fail' }, 'bear'), decision('AAA', 'retest_in_progress')],
    };
    const res = await new WorkstationService(stub([], [], [pass], [{ symbol: 'AAA', sector: 'Banks' }])).decisions();
    expect(res.status).toBe('ok');
    expect(res.rows.map((r) => [r.symbol, r.side, r.stage, r.sector])).toEqual([
      ['AAA', 'bull', 'decision', 'Banks'],
      ['BBB', 'bear', 'setup', null],
    ]);
    expect(res.counts).toMatchObject({ setups: 2, risk: 1, ready: 1, heldBackBy: [{ key: 'latest_bos', count: 1 }] });
    expect(JSON.stringify(res.rows)).not.toMatch(/\d[\d,]*\.\d{2}/);
  });
});
