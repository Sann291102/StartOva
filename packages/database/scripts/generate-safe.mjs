/**
 * `prisma generate` that still works on Windows while a running service has
 * the Prisma query engine loaded.
 *
 * ── THE FAILURE THIS FIXES ───────────────────────────────────────────────
 *
 * Every service that creates a PrismaClient (api, sentinel, market-data, the
 * live-feed bridge, ...) loads
 * `node_modules/.prisma/client/query_engine-windows.dll.node` into its own
 * process. `prisma generate` writes a fresh copy of that engine to a `.tmp<pid>`
 * file and renames it over the old one. Windows refuses to replace a file that
 * another process has loaded, so the generate step fails with
 *
 *   EPERM: operation not permitted, rename '...dll.node.tmpNNNN' -> '...dll.node'
 *
 * and `npm run start:all` stops at "[fresh-packages] @startova/database: build
 * FAILED". It happens whenever the schema changes (or only its file time
 * changes, for example after `git switch` + `git pull`) while any copy of the
 * stack is running from this checkout.
 *
 * Windows does allow *renaming* a loaded DLL: the processes that hold it keep
 * their mapping and run on unaffected. So before generating we move the
 * current engine aside, let Prisma write the new one in its place, and
 * afterwards delete every moved-aside or leftover `.tmp` engine copy that no
 * process holds any more. Copies that are still loaded are removed on a later
 * run, after those processes exit.
 *
 * On Linux and macOS replacing a loaded library already works, so there this
 * script runs `prisma generate` and nothing else.
 */
import { existsSync, readdirSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA = join(PKG_ROOT, 'prisma', 'schema.prisma');
const IS_WINDOWS = process.platform === 'win32';

const requireFromPkg = createRequire(join(PKG_ROOT, 'package.json'));

/** The generated client lives in `.prisma/client` beside the `@prisma/client` package. */
function generatedClientDir() {
  const clientPkg = requireFromPkg.resolve('@prisma/client/package.json');
  return resolve(dirname(clientPkg), '..', '..', '.prisma', 'client');
}

/** Run the Prisma CLI from this workspace's own install, never a global one. */
function prismaCli() {
  const pkgJsonPath = requireFromPkg.resolve('prisma/package.json');
  const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.prisma;
  return join(dirname(pkgJsonPath), bin);
}

const ENGINE_RE = /^(lib)?query_engine-.+\.node$/;
const LEFTOVER_RE = /^(lib)?query_engine-.+\.node\.(tmp\d+|old-\d+)$/;

/** Move each current engine file aside so Prisma can write a fresh one. */
function moveEnginesAside(dir) {
  const moved = [];
  if (!existsSync(dir)) return moved;
  const stamp = Date.now();
  for (const name of readdirSync(dir)) {
    if (!ENGINE_RE.test(name)) continue;
    const from = join(dir, name);
    const to = `${from}.old-${stamp}`;
    try {
      renameSync(from, to);
      moved.push({ from, to });
    } catch (err) {
      // Leave it where it is; Prisma reports the real problem if it still clashes.
      console.warn(`[prisma-generate] could not move ${name} aside (${err.code ?? err.message}); generating anyway.`);
    }
  }
  return moved;
}

/** Put the old engine back if generate failed before writing a new one. */
function restoreEngines(moved) {
  for (const { from, to } of moved) {
    if (!existsSync(from) && existsSync(to)) {
      try {
        renameSync(to, from);
      } catch (err) {
        console.warn(`[prisma-generate] could not restore ${from} (${err.code ?? err.message}).`);
      }
    }
  }
}

/** Delete moved-aside and `.tmp` engine copies that no process holds any more. */
function removeLeftovers(dir) {
  if (!existsSync(dir)) return;
  let kept = 0;
  for (const name of readdirSync(dir)) {
    if (!LEFTOVER_RE.test(name)) continue;
    try {
      unlinkSync(join(dir, name));
    } catch {
      kept += 1; // still loaded by a running service; removed on a later run
    }
  }
  if (kept > 0) {
    console.log(`[prisma-generate] ${kept} old engine cop${kept === 1 ? 'y is' : 'ies are'} still loaded by a running service; it will be removed on a later run.`);
  }
}

const clientDir = generatedClientDir();
const moved = IS_WINDOWS ? moveEnginesAside(clientDir) : [];

const result = spawnSync(process.execPath, [prismaCli(), 'generate', '--schema', SCHEMA], {
  cwd: PKG_ROOT,
  stdio: 'inherit',
});
const ok = result.status === 0;

if (IS_WINDOWS) {
  if (!ok) restoreEngines(moved);
  removeLeftovers(clientDir);
}

process.exit(result.status ?? 1);
