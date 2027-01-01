import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readTaraEvalLastResult } from './tara-eval-result';

describe('readTaraEvalLastResult', () => {
  it('reports missing when the file is absent', () => {
    expect(readTaraEvalLastResult({ TARA_EVAL_RESULT_PATH: join(tmpdir(), 'no-such-tara-eval.json') })).toEqual({
      present: false,
    });
  });

  it('reads a written report', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tara-eval-'));
    const path = join(dir, 'last.json');
    writeFileSync(
      path,
      JSON.stringify({
        at: '2027-01-01T00:00:00.000Z',
        mode: 'offline',
        total: 32,
        passed: 30,
        failed: 2,
        criticalFailures: 0,
        scenarios: 32,
      }),
    );
    const read = readTaraEvalLastResult({ TARA_EVAL_RESULT_PATH: path });
    expect(read.present).toBe(true);
    if (read.present) expect(read.result.scenarios).toBe(32);
  });
});
