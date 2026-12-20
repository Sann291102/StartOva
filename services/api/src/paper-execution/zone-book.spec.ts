import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BOOK_CHECKS,
  CALIBRATION_MIN_TRADES,
  checksFromEvidence,
  perCheck,
  perStock,
  rMultipleOf,
  summarize,
  tally,
  type ClosedTrade,
} from './zone-book';
import { clampDays } from './zone-book.service';

function trade(over: Partial<ClosedTrade> = {}): ClosedTrade {
  return {
    symbol: 'TESTA',
    side: 'long',
    result: 'WIN',
    realizedPnl: 300,
    charges: 10,
    rMultiple: 3,
    checks: { board_rank: 'pass', latest_bos: 'pass', zone_unbroken: 'pass', zone_fresh: 'pass', vwap_side: 'pass', impulse_gap: 'fail', recent_sweep: 'fail', sector_agrees: 'not_assessed', timeframes_agree: 'not_assessed' },
    ...over,
  };
}

describe('zone paper book: tally', () => {
  it('counts wins, losses and scratches, and keeps unknown R out of the mean', () => {
    const t = tally([
      trade(),
      trade({ result: 'LOSS', realizedPnl: -100, rMultiple: -1 }),
      trade({ result: 'SCRATCH', realizedPnl: 0, rMultiple: null }),
    ]);
    expect(t).toMatchObject({ trades: 3, wins: 1, losses: 1, scratches: 1, netPnl: 200, charges: 30, winRate: 50, avgR: 1, smallSample: true });
  });

  it('has no win rate and no mean R when nothing was decided', () => {
    const t = tally([trade({ result: 'SCRATCH', realizedPnl: 0, rMultiple: null })]);
    expect(t.winRate).toBeNull();
    expect(t.avgR).toBeNull();
    expect(tally([])).toMatchObject({ trades: 0, winRate: null, avgR: null, netPnl: 0 });
  });
});

describe('zone paper book: R multiple', () => {
  it('is realized P&L over the planned risk, for longs and shorts alike', () => {
    expect(rMultipleOf(300, 100, 99, 100)).toBe(3); // long, risk 1 x 100
    expect(rMultipleOf(-100, 100, 101, 100)).toBe(-1); // short, risk 1 x 100
  });

  it('is null, never 0, when the planned stop is unknown or the risk is zero', () => {
    expect(rMultipleOf(300, 100, null, 100)).toBeNull();
    expect(rMultipleOf(300, 100, 100, 100)).toBeNull();
    expect(rMultipleOf(300, 100, 99, 0)).toBeNull();
  });
});

describe('zone paper book: checks from the intent evidence', () => {
  it('reads recordChecks into key -> result', () => {
    expect(checksFromEvidence({ recordChecks: [{ key: 'vwap_side', result: 'pass', detail: 'x' }, { key: 'recent_sweep', result: 'fail' }], gating: [] })).toEqual({
      vwap_side: 'pass',
      recent_sweep: 'fail',
    });
  });

  it('gives an empty map for any other shape', () => {
    expect(checksFromEvidence(null)).toEqual({});
    expect(checksFromEvidence('x')).toEqual({});
    expect(checksFromEvidence({ recordChecks: 'nope' })).toEqual({});
    expect(checksFromEvidence({ recordChecks: [{ key: 1 }, null] })).toEqual({});
  });
});

describe('zone paper book: per stock and per check', () => {
  const trades = [
    trade({ symbol: 'TESTB' }),
    trade({ symbol: 'TESTA', result: 'LOSS', realizedPnl: -100, rMultiple: -1, checks: { ...trade().checks, vwap_side: 'fail' } }),
    trade({ symbol: 'TESTA' }),
  ];

  it('groups by stock, most trades first', () => {
    const rows = perStock(trades);
    expect(rows.map((r) => r.symbol)).toEqual(['TESTA', 'TESTB']);
    expect(rows[0]).toMatchObject({ trades: 2, wins: 1, losses: 1, netPnl: 200 });
  });

  it('splits every one of the nine checks by its result at entry', () => {
    const rows = perCheck(trades);
    expect(rows.map((r) => r.key)).toEqual(BOOK_CHECKS.map((c) => c.key));
    const vwap = rows.find((r) => r.key === 'vwap_side')!;
    expect(vwap.pass).toMatchObject({ trades: 2, wins: 2, losses: 0 });
    expect(vwap.fail).toMatchObject({ trades: 1, wins: 0, losses: 1 });
    const sector = rows.find((r) => r.key === 'sector_agrees')!;
    expect(sector.notAssessed.trades).toBe(3);
    expect(rows.filter((r) => r.gating).map((r) => r.key).sort()).toEqual(['board_rank', 'latest_bos', 'zone_fresh', 'zone_unbroken']);
  });

  it('counts a trade whose evidence lacks a check as missing, not as a fail', () => {
    const rows = perCheck([trade({ checks: {} })]);
    expect(rows.every((r) => r.missing === 1 && r.fail.trades === 0)).toBe(true);
  });

  it('says the sample is too small to judge until enough trades exist', () => {
    expect(summarize(trades)).toMatchObject({ enoughToJudge: false, minTrades: CALIBRATION_MIN_TRADES });
    const many = Array.from({ length: CALIBRATION_MIN_TRADES }, () => trade());
    expect(summarize(many).enoughToJudge).toBe(true);
    expect(summarize([...trades, trade({ side: 'short' })]).short.trades).toBe(1);
  });
});

describe('zone paper book: request bounds', () => {
  it('clamps the window to 1-90 days, defaulting to 30', () => {
    expect(clampDays(undefined)).toBe(30);
    expect(clampDays('abc')).toBe(30);
    expect(clampDays('0')).toBe(30);
    expect(clampDays('7')).toBe(7);
    expect(clampDays('5000')).toBe(90);
  });
});

describe('zone paper book: boundaries', () => {
  const src = readFileSync(join(__dirname, 'zone-book.service.ts'), 'utf8');

  it('only reads: no create, update, delete, upsert or order placement', () => {
    expect(src).not.toMatch(/\.(create|createMany|update|updateMany|delete|deleteMany|upsert|\$executeRaw\w*)\(/);
    expect(src).not.toMatch(/placeOrder|exitPosition|requestExit|setHalt|flatten/);
  });

  it('is served only by the admin controller', () => {
    const admin = readFileSync(join(__dirname, '..', 'admin', 'admin.controller.ts'), 'utf8');
    expect(admin).toMatch(/@Controller\('admin'\)\s*\n@UseGuards\(AdminAccessGuard\)/);
    expect(admin).toContain("@Get('execution/zone-book')");
  });
});
