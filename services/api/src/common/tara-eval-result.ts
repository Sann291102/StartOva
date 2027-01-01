import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * Last Tara eval report written by `scripts/eval-tara.mjs`.
 *
 * The file is runtime state, not source. Unset path uses
 * `.runtime/tara-eval-last.json` at the repo root. Missing file is reported
 * as such — never invented scores.
 */

export interface TaraEvalLastResult {
  at: string;
  mode: 'live' | 'offline';
  total: number;
  passed: number;
  failed: number;
  criticalFailures: number;
  scenarios: number;
}

function repoRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 8; i++) {
    if (existsSync(resolve(dir, 'services')) && existsSync(resolve(dir, 'packages'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

export function taraEvalResultPath(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.TARA_EVAL_RESULT_PATH?.trim();
  if (configured) return configured;
  return resolve(repoRoot(__dirname), '.runtime/tara-eval-last.json');
}

export function readTaraEvalLastResult(
  env: NodeJS.ProcessEnv = process.env,
): { present: false } | { present: true; result: TaraEvalLastResult } {
  try {
    const raw = JSON.parse(readFileSync(taraEvalResultPath(env), 'utf8')) as TaraEvalLastResult;
    if (!raw || typeof raw !== 'object' || typeof raw.at !== 'string') return { present: false };
    return { present: true, result: raw };
  } catch {
    return { present: false };
  }
}
