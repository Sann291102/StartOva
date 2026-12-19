#!/usr/bin/env node
/**
 * Build StartOva once, for the production runtime (`npm run prod:start`).
 *
 * Packages first, in dependency order (services import their built `dist/`),
 * then the Nest services. `--with-ui` also builds the web and admin apps for
 * `next start`. Stops at the first failure and says which step.
 *
 * Run it while the stack is STOPPED: `@startova/database` regenerates the
 * Prisma client, whose query engine file is locked by any running service on
 * Windows.
 */
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WITH_UI = process.argv.includes('--with-ui');
const steps = [
  '@startova/types',
  '@startova/database',
  '@startova/ai-core',
  '@startova/market-data',
  '@startova/strategy-core',
  '@startova/api',
  '@startova/sentinel',
  '@startova/startova-ai',
  ...(WITH_UI ? ['@startova/web', '@startova/admin'] : []),
];

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const t0 = Date.now();
for (const ws of steps) {
  const s = Date.now();
  process.stdout.write(`building ${ws} ... `);
  const r = spawnSync(npm, ['run', 'build', '-w', ws], { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.log('FAILED');
    console.error((r.stdout ?? '') + (r.stderr ?? ''));
    console.error(`\nBuild stopped at ${ws}. Nothing was started.`);
    process.exit(1);
  }
  console.log(`ok (${Math.round((Date.now() - s) / 1000)}s)`);
}

let sha = null;
try {
  sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
} catch {
  // Not a git checkout.
}
const dir = join(ROOT, '.runtime');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'build.json'), JSON.stringify({ builtAt: new Date().toISOString(), gitSha: sha, withUi: WITH_UI, steps }, null, 2));
console.log(`\nBuilt ${steps.length} workspaces in ${Math.round((Date.now() - t0) / 1000)}s${sha ? ` at ${sha.slice(0, 7)}` : ''}. Start with: npm run prod:start${WITH_UI ? ' -- --with-ui' : ''}`);
