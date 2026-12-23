/**
 * Every setting the code reads is in `.env.example`.
 *
 * A setting nobody can look up is a setting that is wrong on some server without
 * anyone knowing. CI runs this; it compares names only and never reads a value.
 *
 *   node scripts/check-settings.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['apps/web', 'apps/admin', 'services/api/src', 'services/sentinel/src', 'services/market-data', 'services/startova-ai/src', 'services/company-data/src', 'packages'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', 'coverage', 'prisma']);
/** Set by the runtime or a tool, never by an operator. */
const NOT_SETTINGS = new Set(['NODE_ENV', 'VITEST', 'CI', 'NEXT_RUNTIME', 'NEXT_DIST_DIR', 'NEXT_PHASE', 'PORT', 'OPERATOR_PASSWORD',
  // The logo generator's own knobs (packages/ui/brand).
  'MARK_W', 'STAR_S', 'OUT']);

function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* sources(path);
    } else if (/\.(ts|tsx|mjs|js)$/.test(entry.name) && !/\.(spec|test|d)\.|vitest\.config/.test(entry.name)) {
      yield path;
    }
  }
}

const used = new Map();
for (const root of ROOTS) {
  for (const file of sources(root)) {
    for (const m of readFileSync(file, 'utf8').matchAll(/\benv(?:\.|\[['"])([A-Z][A-Z0-9_]{2,})/g)) {
      if (!NOT_SETTINGS.has(m[1])) used.set(m[1], used.get(m[1]) ?? file.replaceAll('\\', '/'));
    }
  }
}

const documented = new Set([...readFileSync('.env.example', 'utf8').matchAll(/^#?\s?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
const missing = [...used].filter(([name]) => !documented.has(name)).sort();
for (const [name, file] of missing) console.error(`${name} is read in ${file} but is not in .env.example`);
if (missing.length) process.exitCode = 1;
else console.log(`${used.size} settings read by the code, all of them in .env.example`);
