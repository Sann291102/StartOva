import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guard: screens never import from `lib/mock/*` (audit P0, 2026-12-22).
 *
 * `lib/mock/market.ts` mixed real instrument names with invented prices, and
 * Home, the ticker, Markets and the dock fell back to those prices whenever the
 * live feed was unreachable. Names now live in `lib/reference/*` (no values),
 * and a screen without a live price shows "—". This test stops a new import of
 * a mock module from quietly bringing an invented number back.
 *
 * ALLOWED lists the files that still import from `lib/mock/` and are being
 * fixed in the next workstream (option chain expiries and IV, the strategies
 * page). Remove an entry when its file is fixed; the test fails if an entry no
 * longer imports anything from `lib/mock/`, so the list can only shrink.
 */
const ALLOWED = new Set<string>([
  'app/(workspace)/learning/strategies/page.tsx',
  'components/learning/ApplyStrategyDialog.tsx',
  'components/terminal/panels/chart-tabs/OptionChainTab.tsx',
  'components/trade/TradingWorkspace.tsx',
  'lib/assistant/useAssistant.ts',
  'lib/learning/payoff.ts',
]);

const SRC = fileURLToPath(new URL('..', import.meta.url));

/** An import or re-export whose module path goes through a `mock/` folder. */
const MOCK_IMPORT = /\b(?:import|export)\b[^;]*?\bfrom\s*['"][^'"]*\bmock\/[^'"]*['"]/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function rel(file: string): string {
  return relative(SRC, file).split(sep).join('/');
}

function importsMock(file: string): boolean {
  return MOCK_IMPORT.test(readFileSync(file, 'utf8'));
}

describe('no fabricated market data on screens', () => {
  const files = sourceFiles(SRC).filter((f) => !rel(f).startsWith('lib/mock/'));

  it('finds the source tree', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('no screen or helper imports lib/mock/* outside the shrinking allowlist', () => {
    const offenders = files.filter((f) => importsMock(f) && !ALLOWED.has(rel(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  it('every allowlisted file still exists and still imports lib/mock/* (so the list only shrinks)', () => {
    const stale = Array.from(ALLOWED).filter((p) => {
      const full = join(SRC, p);
      return !existsSync(full) || !importsMock(full);
    });
    expect(stale).toEqual([]);
  });

  it('the invented market file is gone', () => {
    expect(existsSync(join(SRC, 'lib/mock/market.ts'))).toBe(false);
  });

  it('the matcher catches both alias and relative imports, and ignores comments about them', () => {
    expect(MOCK_IMPORT.test("import { X } from '@/lib/mock/market';")).toBe(true);
    expect(MOCK_IMPORT.test("import { X } from '../mock/optionChain';")).toBe(true);
    expect(MOCK_IMPORT.test("export { X } from './mock/market';")).toBe(true);
    expect(MOCK_IMPORT.test(" * Replaces `lib/mock/market.ts`'s NEWS constant.")).toBe(false);
    expect(MOCK_IMPORT.test("import { X } from '@/lib/reference/instruments';")).toBe(false);
  });
});
