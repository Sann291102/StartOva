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
 * ALLOWED once listed the files still on `lib/mock/` while they were fixed.
 * It is empty now (option chain, trade IV and the strategies page were fixed
 * in the next PR) and must stay empty: the test fails if an entry no longer
 * imports anything from `lib/mock/`, so the list can only shrink.
 *
 * The import rule alone missed one file: the Depth tab kept its own invented
 * order book as constants, with no import at all. So a second rule looks for
 * rows of price literals written into any source file.
 */
const ALLOWED = new Set<string>([]);

/**
 * Files that may hold price-shaped literals, each with the reason it is not
 * invented market data. An entry that no longer matches fails the test.
 */
const PRICE_LITERALS_ALLOWED = new Map<string, string>([
  ['lib/reference/nseIndices.ts', "NSE's own dated file; Markets shows its columns with that date"],
  ['components/settings/CandlePreview.tsx', 'SVG coordinates of a colour sample, not prices'],
]);

const SRC = fileURLToPath(new URL('..', import.meta.url));

/** An import or re-export whose module path goes through a `mock/` folder. */
const MOCK_IMPORT = /\b(?:import|export)\b[^;]*?\bfrom\s*['"][^'"]*\bmock\/[^'"]*['"]/;

/** An object literal that sets a market value to a number, such as `{ price: 23880.5, qty: 1275 }`. */
const PRICE_ROW = /\{[^{}]*\b(?:price|ltp|bid|ask|premium|lastPrice|previousClose|prevClose|close|spot)\s*:\s*-?[1-9][\d_]*(?:\.\d+)?\s*[,}]/g;

/** One row can be a default or a unit; a table of them is a data set. */
const PRICE_ROWS_MEAN_A_TABLE = 3;

function holdsPriceTable(source: string): boolean {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return (code.match(PRICE_ROW) ?? []).length >= PRICE_ROWS_MEAN_A_TABLE;
}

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

  it('the invented market, option-chain and learning files are gone', () => {
    for (const f of ['lib/mock/market.ts', 'lib/mock/optionChain.ts', 'lib/mock/learning.ts']) {
      expect(existsSync(join(SRC, f)), f).toBe(false);
    }
  });

  it('no source file holds a table of invented prices', () => {
    const offenders = files.filter((f) => holdsPriceTable(readFileSync(f, 'utf8')) && !PRICE_LITERALS_ALLOWED.has(rel(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  it('every file allowed to hold price literals still exists and still holds them', () => {
    const stale = Array.from(PRICE_LITERALS_ALLOWED.keys()).filter((p) => {
      const full = join(SRC, p);
      return !existsSync(full) || !holdsPriceTable(readFileSync(full, 'utf8'));
    });
    expect(stale).toEqual([]);
  });

  it('the price-table matcher catches a written order book, and ignores comments, types and zero defaults', () => {
    const row = '{ price: 23880.5, qty: 1275 },\n';
    expect(holdsPriceTable(row.repeat(3))).toBe(true);
    expect(holdsPriceTable(row)).toBe(false);
    expect(holdsPriceTable(`/* ${row.repeat(3)} */`)).toBe(false);
    expect(holdsPriceTable('interface Q { price: number; }\n'.repeat(3))).toBe(false);
    expect(holdsPriceTable('{ close: 0, open: 0 },\n'.repeat(3))).toBe(false);
  });

  it('the matcher catches both alias and relative imports, and ignores comments about them', () => {
    expect(MOCK_IMPORT.test("import { X } from '@/lib/mock/market';")).toBe(true);
    expect(MOCK_IMPORT.test("import { X } from '../mock/optionChain';")).toBe(true);
    expect(MOCK_IMPORT.test("export { X } from './mock/market';")).toBe(true);
    expect(MOCK_IMPORT.test(" * Replaces `lib/mock/market.ts`'s NEWS constant.")).toBe(false);
    expect(MOCK_IMPORT.test("import { X } from '@/lib/reference/instruments';")).toBe(false);
  });
});
