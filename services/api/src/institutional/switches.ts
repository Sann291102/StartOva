/**
 * The switches of the institutional traders. Everything here is PAPER only.
 *
 *   INSTITUTIONAL_TRADERS=on           watch, keep the readings and test the rules
 *   INSTITUTIONAL_PAPER_EXECUTION=     off       never trade (the default)
 *                                      measured  trade on paper only while the newest test
 *                                                of the rules passed every condition
 *                                      on        trade on paper without waiting for the test
 *
 * An entry also needs PAPER_EXECUTION_ENABLED=true, the square-off sweep, no
 * operator halt and an armed profile. None of these switches is read by the
 * agents that already trade.
 */
export type PaperMode = 'off' | 'measured' | 'on';

const word = (name: string, env: NodeJS.ProcessEnv) => (env[name] ?? '').trim().toLowerCase();

export const institutionalOn = (env: NodeJS.ProcessEnv = process.env): boolean => word('INSTITUTIONAL_TRADERS', env) === 'on';

export function paperMode(env: NodeJS.ProcessEnv = process.env): PaperMode {
  const w = word('INSTITUTIONAL_PAPER_EXECUTION', env);
  return w === 'on' || w === 'measured' ? w : 'off';
}

export interface EntryGate { allowed: boolean; code: 'open' | 'watch_only' | 'paper_engine_off' | 'no_square_off' | 'not_measured' | 'test_not_passed'; text: string }

/** May the agents open a paper trade at all? `test` is the newest finished test of the current rules, null when there is none. */
export function entryGate(test: { passed: boolean } | null, env: NodeJS.ProcessEnv = process.env): EntryGate {
  const mode = paperMode(env);
  if (!institutionalOn(env) || mode === 'off') return { allowed: false, code: 'watch_only', text: 'Watching only. Paper trading is switched off for these agents.' };
  if (word('PAPER_EXECUTION_ENABLED', env) !== 'true') return { allowed: false, code: 'paper_engine_off', text: 'Watching only. The paper engine is switched off.' };
  if (word('SQUARE_OFF_SWEEP_ENABLED', env) === 'false') return { allowed: false, code: 'no_square_off', text: 'Watching only. The end-of-day square-off is switched off, and no agent opens a trade without it.' };
  if (mode === 'on') return { allowed: true, code: 'open', text: 'Trading on paper. The owner opened this without waiting for the test of the rules.' };
  if (!test) return { allowed: false, code: 'not_measured', text: 'Watching only. The rules have not been tested on past candles yet.' };
  return test.passed
    ? { allowed: true, code: 'open', text: 'Trading on paper. The rules passed their test on past candles.' }
    : { allowed: false, code: 'test_not_passed', text: 'Watching only. The rules did not pass their test on past candles.' };
}
