import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The old look is being replaced by the approved boards, page by page. This
 * keeps the replacing honest. `design-migration.json` holds:
 *
 *   pages     every page of the website: "old", "new", or "none" (it only sends
 *             on, or is a tool for developers).
 *   leftover  per file, how many raw colours and opacity classes on tokens it
 *             still has. Tokens are the only colours of the design, and a class
 *             like `bg-card/50` on a token draws nothing.
 *
 * Numbers may only go down, a new file has none, and a page marked "new" loads
 * no file that still has any. After replacing something, run the test once with
 * UPDATE_DESIGN_MIGRATION=1: it writes lower numbers, never higher ones.
 */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const LIST = path.join(ROOT, 'apps/web/src/lib/design-migration.json');
const list = JSON.parse(readFileSync(LIST, 'utf8')) as { pages: Record<string, 'old' | 'new' | 'none'>; leftover: Record<string, number> };
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join('/');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'test' ? [] : files(full);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) ? [full] : [];
  });
}

const TOKEN = 'bg|card|border2?|text|muted|faint|purple|accent|fill|flat|up|down|amber|navy|hover';
const RAW = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3})\b|\brgba?\(/gi;
const FADED = new RegExp(`(?:bg|text|border|ring|from|to|via)-(?:${TOKEN})(?:-[a-z]+)?/(?:\\d+|\\[)`, 'g');
export function leftovers(source: string): number {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  return (code.match(RAW)?.length ?? 0) + (code.match(FADED)?.length ?? 0);
}

const WEB = path.join(ROOT, 'apps/web/src');
/** The candle colours a person starts with. They are a setting, not the look of a page. */
const SETTINGS = 'apps/web/src/lib/settings/preferences.ts';
const all = ['apps/web/src', 'apps/admin/src', 'packages/ui/src'].flatMap((d) => files(path.join(ROOT, d)));
const count = new Map(all.map((f) => [rel(f), leftovers(readFileSync(f, 'utf8'))]));
const routes = files(path.join(WEB, 'app')).filter((f) => path.basename(f) === 'page.tsx');
const routeOf = (f: string) => `/${path.relative(path.join(WEB, 'app'), path.dirname(f)).split(path.sep).filter((p) => !/^\(.*\)$/.test(p)).join('/')}`;

/** Every file a page loads, from its own imports. The frame around it is judged with the frame. */
function loaded(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  for (const [, from] of Array.from(readFileSync(entry, 'utf8').matchAll(/(?:from\s+|import\(\s*)['"]([^'"]+)['"]/g))) {
    const base = from!.startsWith('@/') ? path.join(WEB, from!.slice(2)) : from!.startsWith('.') ? path.resolve(path.dirname(entry), from!) : null;
    const file = base && ['.tsx', '.ts', '/index.tsx', '/index.ts'].map((end) => base + end).find(existsSync);
    if (file) loaded(file, seen);
  }
  return seen;
}

describe('replacing the old look', () => {
  if (process.env.UPDATE_DESIGN_MIGRATION) {
    const lower = Object.entries(list.leftover).map(([f, n]) => [f, Math.min(n, count.get(f) ?? 0)] as const).filter(([, n]) => n > 0);
    list.leftover = Object.fromEntries(lower);
    writeFileSync(LIST, `${JSON.stringify(list, null, 2)}\n`);
  }

  it('finds what it looks for', () => {
    expect(leftovers(`<a className="bg-card/50 text-up/[0.1]" style={{ color: '#fff' }} />`)).toBe(3);
    expect(leftovers('/* #fff */ // bg-card/50\n<a className="bg-card w-1/2" href="#auth" />')).toBe(0);
  });

  it('no file has more raw colours or faded tokens than it had', () => {
    expect(Array.from(count).filter(([f, n]) => n > (list.leftover[f] ?? 0)).map(([f, n]) => `${f}: ${n}, allowed ${list.leftover[f] ?? 0}`)).toEqual([]);
  });

  it('knows every page', () => {
    expect(Object.keys(list.pages).sort()).toEqual(routes.map(routeOf).sort());
  });

  it('a page marked new loads nothing of the old look', () => {
    const wrong = routes.filter((f) => list.pages[routeOf(f)] === 'new').flatMap((f) => Array.from(loaded(f)).map(rel).filter((x) => x !== SETTINGS && (count.get(x) ?? 0) > 0).map((x) => `${routeOf(f)} loads ${x}`));
    expect(wrong).toEqual([]);
  });
});
