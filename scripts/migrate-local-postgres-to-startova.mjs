#!/usr/bin/env node
/**
 * One-time move of a local Postgres stored under the old names into the StartOva names.
 *
 *   npm run db:migrate-local-to-startova            (stop the app first)
 *
 * Before: container `tradew-postgres`, volume `docker_tradew-postgres-data`,
 *         role and database `tradew` (and `tradew-pgadmin` beside it).
 * After:  container `startova-postgres`, volume `startova-postgres-data`,
 *         role and database `startova`; `startova-pgadmin` on
 *         `startova-pgadmin-data`. DATABASE_URL in the repo's .env files is
 *         rewritten to match (each file is backed up first).
 *
 * Nothing is deleted. The old containers are only STOPPED and the old volumes
 * are only READ (copied), so rolling back is: stop the new containers, start
 * the old ones, restore the `.env.pre-startova.bak` files. The final output
 * prints both the rollback and the clean-up commands.
 *
 * Steps, each checked before the next:
 *   1. Find the old container and the volume it actually mounts, and count the
 *      rows of every table, to compare afterwards.
 *   2. Refuse if anything with a new name already exists.
 *   3. Stop the old container; copy its volume into the new volume.
 *   4. On the copy (in a temporary container with no ports): rename the role
 *      and the database, and set the role's password.
 *   5. Start the new containers with infra/docker/docker-compose.yml.
 *   6. Recount every table and require the counts to match.
 *   7. Rewrite DATABASE_URL in the .env files.
 *
 * Every name can be overridden through environment variables (see CONFIG),
 * which is how the script is tested against throwaway containers without
 * touching a real database.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

const CONFIG = {
  oldContainer: env.MIGRATE_OLD_CONTAINER || 'tradew-postgres',
  oldRole: env.MIGRATE_OLD_ROLE || 'tradew',
  oldDb: env.MIGRATE_OLD_DB || 'tradew',
  newContainer: env.MIGRATE_NEW_CONTAINER || 'startova-postgres',
  newVolume: env.MIGRATE_NEW_VOLUME || 'startova-postgres-data',
  newRole: env.MIGRATE_NEW_ROLE || 'startova',
  newDb: env.MIGRATE_NEW_DB || 'startova',
  oldPgadmin: env.MIGRATE_OLD_PGADMIN ?? 'tradew-pgadmin',
  newPgadminVolume: env.MIGRATE_NEW_PGADMIN_VOLUME || 'startova-pgadmin-data',
  composeFile: env.MIGRATE_COMPOSE_FILE || join(ROOT, 'infra', 'docker', 'docker-compose.yml'),
  envFiles: (env.MIGRATE_ENV_FILES ? env.MIGRATE_ENV_FILES.split(';') : ['.env', 'packages/database/.env', 'services/api/.env'].map((f) => join(ROOT, f))).filter(Boolean),
  image: env.MIGRATE_IMAGE || 'pgvector/pgvector:pg16',
};

const TEMP = `${CONFIG.newContainer}-migrate`;
const log = (m) => console.log(`[migrate] ${m}`);
const fail = (m) => {
  console.error(`\n[migrate] STOPPED: ${m}\n[migrate] Nothing was deleted. The old container was left as it was found, or only stopped.`);
  process.exit(1);
};

function sh(cmd, args, { allowFail = false, input } = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', input });
  if (r.status !== 0 && !allowFail) fail(`${cmd} ${args.join(' ')}\n${(r.stderr || r.stdout || '').trim()}`);
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const docker = (...a) => sh('docker', a);
const dockerTry = (...a) => sh('docker', a, { allowFail: true });
const exists = (kind, name) => dockerTry(kind, 'inspect', name).ok;

function psql(container, user, db, sql) {
  return sh('docker', ['exec', '-i', container, 'psql', '-U', user, '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAt'], { input: sql }).out;
}

function waitReady(container, user) {
  for (let i = 0; i < 90; i++) {
    if (dockerTry('exec', container, 'pg_isready', '-U', user).ok) {
      // pg_isready can pass a moment before the server accepts queries.
      if (dockerTry('exec', container, 'psql', '-U', user, '-d', 'postgres', '-qAtc', 'select 1').ok) return;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  }
  fail(`${container} did not become ready`);
}

/** Exact row count of every table in every non-template database: "db.schema.table=count" lines. */
function rowCounts(container, user) {
  const dbs = psql(container, user, 'postgres', 'select datname from pg_database where not datistemplate order by 1;').split('\n').filter(Boolean);
  const lines = [];
  for (const db of dbs) {
    const tables = psql(
      container,
      user,
      db,
      "select format('%I.%I', schemaname, tablename) from pg_tables where schemaname not in ('pg_catalog','information_schema') order by 1;",
    )
      .split('\n')
      .filter(Boolean);
    if (!tables.length) continue;
    const sql = tables.map((t) => `select '${t.replace(/'/g, "''")}', count(*) from ${t}`).join(' union all ') + ';';
    for (const row of psql(container, user, db, sql).split('\n').filter(Boolean)) {
      const [t, n] = row.split('|');
      lines.push(`${db}.${t}=${n}`);
    }
  }
  return lines.sort();
}

function mountedVolume(container, destination) {
  const mounts = JSON.parse(docker('inspect', container, '--format', '{{json .Mounts}}').out);
  const m = mounts.find((x) => x.Destination === destination);
  if (!m || m.Type !== 'volume') fail(`${container} has no named volume at ${destination}`);
  return m.Name;
}

function copyVolume(from, to) {
  docker('volume', 'create', to);
  docker('run', '--rm', '-v', `${from}:/from:ro`, '-v', `${to}:/to`, '--entrypoint', 'sh', CONFIG.image, '-c', 'cp -a /from/. /to/');
}

function sqlLiteral(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;

// ── 1. what is there ─────────────────────────────────────────────────────────
if (!dockerTry('version', '--format', '{{.Server.Version}}').ok) fail('Docker is not running.');
if (!exists('container', CONFIG.oldContainer)) {
  if (exists('container', CONFIG.newContainer)) {
    log(`${CONFIG.newContainer} already exists and ${CONFIG.oldContainer} does not: this machine is already migrated.`);
    process.exit(0);
  }
  fail(`no container named ${CONFIG.oldContainer}. Nothing to migrate.`);
}
const oldVolume = mountedVolume(CONFIG.oldContainer, '/var/lib/postgresql/data');
log(`old database: container ${CONFIG.oldContainer}, volume ${oldVolume}, role/db ${CONFIG.oldRole}/${CONFIG.oldDb}`);

// ── 2. refuse to overwrite ───────────────────────────────────────────────────
for (const [kind, name] of [
  ['container', CONFIG.newContainer],
  ['container', TEMP],
  ['volume', CONFIG.newVolume],
]) {
  if (exists(kind, name)) fail(`a ${kind} named ${name} already exists. Remove it first if it is empty, or this machine is already migrated.`);
}

const wasRunning = docker('inspect', CONFIG.oldContainer, '--format', '{{.State.Running}}').out === 'true';
if (!wasRunning) {
  docker('start', CONFIG.oldContainer);
}
waitReady(CONFIG.oldContainer, CONFIG.oldRole);
const roles = psql(CONFIG.oldContainer, CONFIG.oldRole, 'postgres', 'select rolname from pg_roles;').split('\n');
const dbs = psql(CONFIG.oldContainer, CONFIG.oldRole, 'postgres', 'select datname from pg_database;').split('\n');
if (!roles.includes(CONFIG.oldRole)) fail(`role ${CONFIG.oldRole} not found`);
if (!dbs.includes(CONFIG.oldDb)) fail(`database ${CONFIG.oldDb} not found`);
if (roles.includes(CONFIG.newRole)) fail(`a role named ${CONFIG.newRole} already exists in the old database`);
if (dbs.includes(CONFIG.newDb)) fail(`a database named ${CONFIG.newDb} already exists in the old server`);
const before = rowCounts(CONFIG.oldContainer, CONFIG.oldRole);
log(`counted rows in ${before.length} tables`);

// ── 3. copy ──────────────────────────────────────────────────────────────────
log(`stopping ${CONFIG.oldContainer} (kept, not removed)`);
// A generous timeout: the default 10 s can kill a busy server mid-shutdown.
docker('stop', '-t', '120', CONFIG.oldContainer);
log(`copying ${oldVolume} -> ${CONFIG.newVolume}`);
copyVolume(oldVolume, CONFIG.newVolume);

// ── 4. rename role and database on the copy ─────────────────────────────────
const envUrls = CONFIG.envFiles.filter(existsSync).flatMap((f) =>
  readFileSync(f, 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^\s*DATABASE_URL\s*=/.test(l)),
);
// Keep the password the .env files already use, unless it is the old default.
let password = CONFIG.newRole;
for (const l of envUrls) {
  const m = l.match(/postgres(?:ql)?:\/\/([^:@/]+):([^@]*)@/);
  if (m && m[1] === CONFIG.oldRole && m[2] && m[2] !== CONFIG.oldRole) password = decodeURIComponent(m[2]);
}

log('renaming role and database on the copy');
docker('run', '-d', '--name', TEMP, '-v', `${CONFIG.newVolume}:/var/lib/postgresql/data`, CONFIG.image);
try {
  waitReady(TEMP, CONFIG.oldRole);
  // The role in use cannot rename itself, so a temporary superuser does it.
  psql(TEMP, CONFIG.oldRole, 'postgres', 'CREATE ROLE startova_migrator SUPERUSER LOGIN;');
  psql(
    TEMP,
    'startova_migrator',
    'postgres',
    [
      `ALTER ROLE ${ident(CONFIG.oldRole)} RENAME TO ${ident(CONFIG.newRole)};`,
      `ALTER ROLE ${ident(CONFIG.newRole)} PASSWORD ${sqlLiteral(password)};`,
      `ALTER DATABASE ${ident(CONFIG.oldDb)} RENAME TO ${ident(CONFIG.newDb)};`,
    ].join('\n'),
  );
  psql(TEMP, CONFIG.newRole, 'postgres', 'DROP ROLE startova_migrator;');
} finally {
  dockerTry('stop', TEMP);
  dockerTry('rm', TEMP);
}

// ── 5. pgAdmin (optional) ───────────────────────────────────────────────────
let pgadminMoved = false;
if (CONFIG.oldPgadmin && exists('container', CONFIG.oldPgadmin) && !exists('volume', CONFIG.newPgadminVolume)) {
  const v = mountedVolume(CONFIG.oldPgadmin, '/var/lib/pgadmin');
  log(`copying pgAdmin ${v} -> ${CONFIG.newPgadminVolume}`);
  dockerTry('stop', '-t', '60', CONFIG.oldPgadmin);
  copyVolume(v, CONFIG.newPgadminVolume);
  pgadminMoved = true;
}

// ── 6. start the new containers and verify ──────────────────────────────────
log(`starting ${CONFIG.newContainer} from ${CONFIG.composeFile}`);
docker('compose', '-f', CONFIG.composeFile, 'up', '-d', 'postgres', ...(pgadminMoved ? ['pgadmin'] : []));
waitReady(CONFIG.newContainer, CONFIG.newRole);
const renamedBefore = before.map((l) => (l.startsWith(`${CONFIG.oldDb}.`) ? `${CONFIG.newDb}.${l.slice(CONFIG.oldDb.length + 1)}` : l)).sort();
const after = rowCounts(CONFIG.newContainer, CONFIG.newRole);
if (JSON.stringify(after) !== JSON.stringify(renamedBefore)) {
  const diff = renamedBefore.filter((l) => !after.includes(l)).slice(0, 10);
  fail(`row counts differ after the copy (first differences: ${diff.join(', ')}). The new container is up for inspection; the old one is stopped and untouched.`);
}
log(`row counts match in all ${after.length} tables`);

// ── 7. .env files ────────────────────────────────────────────────────────────
const changedEnv = [];
for (const f of CONFIG.envFiles) {
  if (!existsSync(f)) continue;
  const text = readFileSync(f, 'utf8');
  const next = text.replace(/^(\s*DATABASE_URL\s*=\s*["']?postgres(?:ql)?:\/\/)([^:@/]+)(:[^@]*)?(@[^/]+\/)([^?"'\s]+)/gm, (all, pre, user, pw, host, db) => {
    if (user !== CONFIG.oldRole || db !== CONFIG.oldDb) return all;
    const newPw = pw === `:${CONFIG.oldRole}` ? `:${encodeURIComponent(password)}` : pw ?? '';
    return `${pre}${CONFIG.newRole}${newPw}${host}${CONFIG.newDb}`;
  });
  if (next !== text) {
    copyFileSync(f, `${f}.pre-startova.bak`);
    writeFileSync(f, next);
    changedEnv.push(f);
  }
}
log(changedEnv.length ? `DATABASE_URL updated in: ${changedEnv.join(', ')} (backups: *.pre-startova.bak)` : 'no .env file pointed at the old database');

console.log(`
[migrate] Done. The app can be started again.

  Rollback (if anything looks wrong):
    docker compose -f "${CONFIG.composeFile}" stop
    docker start ${CONFIG.oldContainer}${pgadminMoved ? ` ${CONFIG.oldPgadmin}` : ''}
    restore each *.pre-startova.bak over its .env

  Clean-up, once you are happy (this deletes the old copy):
    docker rm ${CONFIG.oldContainer}${pgadminMoved ? ` ${CONFIG.oldPgadmin}` : ''}
    docker volume rm ${oldVolume}
`);
