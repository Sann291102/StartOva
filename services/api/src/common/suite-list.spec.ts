import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';

/**
 * This workspace and the website name the test files they run. A file that is not
 * named is green by never running, which is how five files here and one of the
 * website went unnoticed.
 */
const REPO = join(__dirname, '../../../..');
const tests = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return tests(path);
    return /\.(spec|test)\.tsx?$/.test(e.name) ? [path] : [];
  });

it.each([
  ['services/api', 'vitest.config.ts'],
  ['apps/web', 'vitest.config.mjs'],
])('%s runs every test file it holds', (workspace, config) => {
  const root = join(REPO, workspace);
  const patterns = [...readFileSync(join(root, config), 'utf8').matchAll(/^\s*'(src\/[^']+\.(?:spec|test)\.[^']+)'/gm)].map((m) => m[1]);
  const listed = (file: string) =>
    patterns.some((p) => {
      const source = p.replace(/[\\.+()[\]]/g, '\\$&').replace(/\{([^}]+)\}/g, (_, x: string) => `(${x.replaceAll(',', '|')})`).replaceAll('**/', '\u0000').replaceAll('*', '[^/]*').replaceAll('\u0000', '(.*/)?');
      return new RegExp(`^${source}$`).test(file);
    });
  const missing = tests(join(root, 'src')).map((f) => relative(root, f).replaceAll('\\', '/')).filter((f) => !listed(f));
  expect(missing).toEqual([]);
});
