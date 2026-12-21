import { describe, expect, it } from 'vitest';
import { OPS_RECENT_RUNS, runView, summariseCarryOver, summariseRuns, type RunRow } from './intelligence-ops';
import { planCarryOver } from './sentinel-carry-over';

const NOW = new Date('2026-12-22T06:00:00Z');

function run(over: Partial<RunRow>): RunRow {
  return {
    runId: 'r',
    trigger: 'candle',
    status: 'ok',
    marketOpen: true,
    candleAt: null,
    stage: null,
    outcome: null,
    decisions: null,
    startedAt: new Date(NOW.getTime() - 60_000),
    finishedAt: new Date(NOW.getTime() - 30_000),
    ...over,
  };
}

describe('intelligence ops: passes', () => {
  it('counts the last 24 hours by status and ignores older rows', () => {
    const day = [
      run({ status: 'ok' }),
      run({ status: 'ok' }),
      run({ status: 'error' }),
      run({ status: 'credential', finishedAt: null }),
      run({ status: 'running', finishedAt: null }),
      run({ status: 'weird' }),
      run({ status: 'ok', startedAt: new Date(NOW.getTime() - 25 * 3_600_000) }),
    ];
    const s = summariseRuns(day, [], null, NOW);
    expect(s.last24h).toEqual({ running: 1, ok: 2, error: 1, credential: 1, other: 1, total: 6 });
  });

  it('takes the median of passes that finished ok only', () => {
    const at = (startS: number, endS: number | null) =>
      run({ startedAt: new Date(NOW.getTime() - startS * 1000), finishedAt: endS === null ? null : new Date(NOW.getTime() - endS * 1000) });
    expect(summariseRuns([at(100, 90), at(100, 70), at(100, null)], [], null, NOW).medianDurationMs).toBe(20_000);
    expect(summariseRuns([at(100, 90), at(100, 70), at(100, 40)], [], null, NOW).medianDurationMs).toBe(30_000);
    expect(summariseRuns([], [], null, NOW).medianDurationMs).toBeNull();
    // A pass stopped early by a Dhan login does not drag the median down.
    const quickCredential = run({ status: 'credential', startedAt: new Date(NOW.getTime() - 100_000), finishedAt: new Date(NOW.getTime() - 99_900) });
    expect(summariseRuns([at(100, 40), quickCredential, quickCredential], [], null, NOW).medianDurationMs).toBe(60_000);
  });

  it('lists at most the newest few, with decision counts and a clean outcome', () => {
    const many = Array.from({ length: OPS_RECENT_RUNS + 5 }, (_, i) => run({ runId: `r${i}` }));
    expect(summariseRuns([], many, null, NOW).recent).toHaveLength(OPS_RECENT_RUNS);

    const v = runView(run({ decisions: [{}, {}, {}], outcome: { setups: 4, waiting: 1, ready: 'x', extra: 9 } }));
    expect(v.decisions).toBe(3);
    expect(v.outcome).toEqual({ setups: 4, waiting: 1, retesting: 0, ready: 0, invalidated: 0 });
    expect(v.durationMs).toBe(30_000);
    expect(runView(run({ decisions: null, outcome: [1, 2], finishedAt: null }))).toMatchObject({ decisions: null, outcome: null, durationMs: null });
  });

  it('reports when the newest ok pass finished', () => {
    const ok = run({ finishedAt: new Date('2026-12-22T05:55:00Z') });
    expect(summariseRuns([], [], ok, NOW).lastOkAt).toBe('2026-12-22T05:55:00.000Z');
    expect(summariseRuns([], [], null, NOW).lastOkAt).toBeNull();
  });
});

describe('intelligence ops: carry-over preview', () => {
  it('matches the script plan as counts, with no user ids or symbols', () => {
    const t = (m: number) => new Date(NOW.getTime() - m * 60_000);
    const plan = planCarryOver(
      [
        { userId: 'u1', symbol: 'NIFTY', createdAt: t(1) },
        { userId: 'u1', symbol: 'GOLDM', createdAt: t(2) },
        { userId: 'u2', symbol: 'RELIANCE', createdAt: t(3) },
        { userId: 'u3', symbol: 'bad symbol!', createdAt: t(4) },
      ],
      new Set(['NIFTY', 'RELIANCE']),
      new Map([['u2', new Set(['RELIANCE'])]]),
    );
    const p = summariseCarryOver(plan, 4, false);
    expect(p).toEqual({
      watchesRead: 4,
      truncated: false,
      customers: 3,
      customersToPin: 1,
      toPin: 1,
      skipped: { not_scanned: 1, invalid_symbol: 1, already_pinned: 1, pin_limit: 0 },
    });
    expect(JSON.stringify(p)).not.toMatch(/u1|u2|NIFTY|RELIANCE/);
  });
});
