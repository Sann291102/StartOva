#!/usr/bin/env node
/**
 * StartOva runtime supervisor — the production way to run the trading stack.
 *
 *   npm run prod:build     build once (packages, then services)
 *   npm run prod:start     this file: start and supervise the stack
 *   npm run prod:status    what is running, restarts, last health answer
 *   npm run prod:stop      stop everything this supervisor started
 *   npm run prod:restart -- <service> [--force]
 *
 * ── WHY THIS EXISTS ───────────────────────────────────────────────────────
 *
 * `npm run start:all` runs developer processes: `nest start --watch` and
 * `uvicorn --reload`. A watch process restarts the trading API whenever a file
 * it follows changes — on 2026-12-17 the API restarted at 12:00 IST in the
 * middle of the session with no code edit, and on 15 Dec it restarted 14
 * times in market hours. Nothing restarted a process that crashed, and a
 * reboot left nothing running.
 *
 * This runs the BUILT services (no watch, no reload), restarts a process only
 * when it exits or stops answering for minutes, refuses to start a second copy
 * of itself or of any service whose port is already taken, and keeps its
 * state on disk so `prod:status` and `prod:stop` work from any terminal.
 *
 * It deliberately does NOT: kill processes it did not start (a taken port is a
 * refusal, not a takeover — unlike start:all's cleanup); run database
 * migrations; renew the Dhan token (that is `npm run dhan:login`, which needs
 * a human); or restart a service that answers but reports itself degraded —
 * a restart cannot fix a dead Dhan token, and the bridge already waits for a
 * new one. Every scheduler and worker stays where it is (Nest leader leases in
 * Postgres); this only runs processes.
 */
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import os from 'node:os';
import {
  closeSync, createWriteStream, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { inMarketHours, restartDelay, shouldRestartForSilence } from './policy.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// STARTOVA_* names first; the pre-StartOva TRADEW_* names are still honoured.
const RUNTIME_DIR = process.env.STARTOVA_RUNTIME_DIR || process.env.TRADEW_RUNTIME_DIR || join(ROOT, '.runtime');
const LOG_DIR = process.env.STARTOVA_RUNTIME_LOG_DIR || process.env.TRADEW_RUNTIME_LOG_DIR || join(ROOT, '.logs', 'runtime');
const LOCK = join(RUNTIME_DIR, 'supervisor.lock');
const STATUS = join(RUNTIME_DIR, 'status.json');
const CONTROL = join(RUNTIME_DIR, 'control.json');
const HEALTH_EVERY_MS = 15_000;
const LOG_ROTATE_BYTES = 25 * 1024 * 1024;
const WITH_UI = process.argv.includes('--with-ui');
const NO_MIGRATE = process.argv.includes('--no-migrate');
/**
 * This boot, to the minute. A PID alone is not an identity: after a reboot
 * Windows hands out the same numbers again, so a lock or a recorded child PID
 * from before the reboot could match an unrelated process - refusing to start,
 * or worse, killing it. Every recorded PID carries the boot it belongs to.
 */
const BOOT = Math.round((Date.now() / 1000 - os.uptime()) / 60);

mkdirSync(RUNTIME_DIR, { recursive: true });
mkdirSync(LOG_DIR, { recursive: true });

// ---------------------------------------------------------------- config

/** Root .env, parsed without touching process.env (services load it themselves). */
function readRootEnv() {
  const path = join(ROOT, '.env');
  if (!existsSync(path)) return {};
  const out = {};
  for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    let v = line.slice(eq + 1).trim();
    if (v.length >= 2 && ((v[0] === '"' && v.endsWith('"')) || (v[0] === "'" && v.endsWith("'")))) v = v.slice(1, -1);
    out[line.slice(0, eq).trim()] = v;
  }
  return out;
}
const fileEnv = readRootEnv();
const setting = (key, fallback) => process.env[key] || fileEnv[key] || fallback;
const port = (key, fallback) => Number(setting(key, String(fallback)));
/** A port read under its current name, then its pre-StartOva name. */
const portRenamed = (key, legacyKey, fallback) => Number(setting(key, '') || setting(legacyKey, String(fallback)));

const NODE = process.execPath;
const TS_NODE = join(ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
const NEXT = join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
// STARTOVA_PYTHON (or its old name TRADEW_PYTHON) overrides the venv
// interpreter (e.g. a machine whose Python dependencies are installed globally).
const PY =
  process.env.STARTOVA_PYTHON ||
  process.env.TRADEW_PYTHON ||
  (process.platform === 'win32'
    ? join(ROOT, 'services', 'sentinel-py', '.venv', 'Scripts', 'python.exe')
    : join(ROOT, 'services', 'sentinel-py', '.venv', 'bin', 'python'));

const API_PORT = port('API_PORT', 4000);
const SERVICES = [
  {
    id: 'live-feed',
    name: 'Dhan live-feed bridge',
    cwd: 'services/market-data',
    // ts-node in transpile-only mode: the bridge is a script, not a Nest app.
    // No watch flag anywhere.
    cmd: NODE,
    args: [TS_NODE, '-T', '--project', 'tsconfig.scripts.json', 'scripts/live-feed-server.ts'],
    port: port('DHAN_LIVE_PORT', 4600),
    health: '/health',
    requires: [TS_NODE],
  },
  {
    id: 'api',
    name: 'API (execution, scanner, CEO, session orchestrator, workers)',
    cwd: 'services/api',
    cmd: NODE,
    args: ['--enable-source-maps', 'dist/main.js'],
    port: API_PORT,
    health: '/health',
    requires: ['services/api/dist/main.js'],
  },
  {
    id: 'sentinel',
    name: 'Sentinel',
    cwd: 'services/sentinel',
    cmd: NODE,
    args: ['--enable-source-maps', 'dist/main.js'],
    port: port('SENTINEL_PORT', 4010),
    health: '/health',
    requires: ['services/sentinel/dist/main.js'],
  },
  {
    id: 'sentinel-py',
    name: 'Sentinel Python (watch poller)',
    cwd: 'services/sentinel-py',
    cmd: PY,
    args: ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port('SENTINEL_PY_PORT', 4011))],
    port: port('SENTINEL_PY_PORT', 4011),
    health: '/health',
    requires: [PY],
  },
  {
    id: 'startova-ai',
    name: 'StartOva AI assistant',
    cwd: 'services/startova-ai',
    cmd: NODE,
    args: ['dist/main.js'],
    port: portRenamed('STARTOVA_AI_PORT', 'TRADEW_AI_PORT', 4020),
    health: '/health',
    requires: ['services/startova-ai/dist/main.js'],
  },
  ...(WITH_UI
    ? [
        { id: 'web', name: 'Web app', cwd: 'apps/web', cmd: NODE, args: [NEXT, 'start', '-p', String(port('WEB_PORT', 3000))], port: port('WEB_PORT', 3000), health: '/', requires: [NEXT, 'apps/web/.next/BUILD_ID'] },
        { id: 'admin', name: 'Admin console', cwd: 'apps/admin', cmd: NODE, args: [NEXT, 'start', '-p', String(port('ADMIN_PORT', 3001))], port: port('ADMIN_PORT', 3001), health: '/login', requires: [NEXT, 'apps/admin/.next/BUILD_ID'] },
      ]
    : []),
];

// ---------------------------------------------------------------- helpers

const ts = () => new Date().toISOString();
function log(msg) {
  const line = `[${ts()}] [supervisor] ${msg}`;
  console.log(line);
  appendLog('supervisor', line + '\n');
}

const streams = new Map();
function appendLog(id, text) {
  const path = join(LOG_DIR, `${id}.log`);
  let s = streams.get(id);
  try {
    if (s && existsSync(path) && statSync(path).size > LOG_ROTATE_BYTES) {
      s.end();
      s = null;
      renameSync(path, `${path}.1`);
    }
  } catch {
    // Rotation is best effort.
  }
  if (!s) {
    s = createWriteStream(path, { flags: 'a' });
    streams.set(id, s);
  }
  s.write(text);
}

function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-pid, 'SIGTERM');
  } catch {
    // Already gone.
  }
}

/** Is something already listening on 127.0.0.1:port? */
function portTaken(p) {
  return new Promise((done) => {
    const sock = net.connect({ host: '127.0.0.1', port: p });
    const finish = (v) => {
      sock.destroy();
      done(v);
    };
    sock.setTimeout(1_000, () => finish(false));
    sock.once('connect', () => finish(true));
    sock.once('error', () => finish(false));
  });
}

async function answers(url) {
  try {
    const res = await fetch(url, { headers: { 'x-startova-caller': 'supervisor' }, signal: AbortSignal.timeout(5_000), redirect: 'manual' });
    let verdict = null;
    if ((res.headers.get('content-type') ?? '').includes('json')) {
      const body = await res.json().catch(() => null);
      verdict = body?.status ?? (body?.ok === true ? 'ok' : null);
    }
    // Any HTTP answer below 500 means the process is alive and serving.
    return { ok: res.status < 500, httpStatus: res.status, verdict };
  } catch (err) {
    return { ok: false, httpStatus: null, verdict: null, error: err?.name === 'TimeoutError' ? 'no answer within 5 s' : String(err?.message ?? err) };
  }
}

// ---------------------------------------------------------------- lock

function acquireLock() {
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(LOCK, 'wx');
      writeSync(fd, JSON.stringify({ pid: process.pid, boot: BOOT, startedAt: ts(), root: ROOT }));
      closeSync(fd);
      return true;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let held = null;
      try {
        held = JSON.parse(readFileSync(LOCK, 'utf8'));
      } catch {
        // Unreadable lock: treat as stale.
      }
      if (held?.pid && held.boot === BOOT && pidAlive(held.pid)) {
        console.error(`StartOva runtime is already running (supervisor pid ${held.pid}, started ${held.startedAt}). Use npm run prod:status.`);
        return false;
      }
      unlinkSync(LOCK); // stale: its supervisor is gone
    }
  }
  return false;
}

function releaseLock() {
  try {
    const held = JSON.parse(readFileSync(LOCK, 'utf8'));
    if (held.pid === process.pid) unlinkSync(LOCK);
  } catch {
    // Nothing to release.
  }
}

// ---------------------------------------------------------------- services

const state = new Map(
  SERVICES.map((svc) => [
    svc.id,
    { svc, proc: null, pid: null, state: 'pending', startedAt: null, lastAnsweredAt: null, lastHealth: null, restarts: 0, crashes: [], attempt: 0, lastExit: null, timer: null, note: null },
  ]),
);
let stopping = false;

function start(id) {
  const s = state.get(id);
  if (stopping || s.proc) return;
  const { svc } = s;
  const env = { ...process.env, FORCE_COLOR: '0' };
  // Every Node/Python service reports heartbeats to the API.
  if (!env.TELEMETRY_INGEST_URL && !fileEnv.TELEMETRY_INGEST_URL) env.TELEMETRY_INGEST_URL = `http://127.0.0.1:${API_PORT}`;
  const proc = spawn(svc.cmd, svc.args, { cwd: join(ROOT, svc.cwd), env, windowsHide: true, detached: process.platform !== 'win32' });
  s.proc = proc;
  s.pid = proc.pid;
  s.state = 'starting';
  s.startedAt = Date.now();
  s.lastAnsweredAt = null;
  s.note = null;
  log(`started ${id} (pid ${proc.pid})`);
  const pipe = (chunk) => {
    const text = chunk.toString();
    appendLog(id, text.split(/\r?\n/).filter(Boolean).map((l) => `[${ts()}] ${l}\n`).join(''));
  };
  proc.stdout.on('data', pipe);
  proc.stderr.on('data', pipe);
  proc.on('error', (err) => {
    log(`${id} failed to spawn: ${err.message}`);
  });
  proc.on('exit', (code, signal) => onExit(id, code, signal));
}

function onExit(id, code, signal) {
  const s = state.get(id);
  const upMs = s.startedAt ? Date.now() - s.startedAt : 0;
  s.proc = null;
  s.pid = null;
  s.lastExit = { code, signal, at: ts(), upSeconds: Math.round(upMs / 1000) };
  if (stopping || s.state === 'stopped') {
    s.state = 'stopped';
    return;
  }
  s.crashes.push(Date.now());
  s.crashes = s.crashes.filter((t) => Date.now() - t < 60 * 60_000);
  const plan = restartDelay(s.crashes, upMs, s.attempt);
  s.attempt = plan.attempt;
  s.restarts += 1;
  s.state = plan.crashLooping ? 'crash-looping' : 'backoff';
  s.note = plan.crashLooping
    ? `crashed ${s.crashes.length} times recently; pausing ${Math.round(plan.delayMs / 60_000)} min before the next attempt`
    : null;
  log(`${id} exited (code ${code}, signal ${signal}, up ${s.lastExit.upSeconds}s); restarting in ${Math.round(plan.delayMs / 1000)}s${plan.crashLooping ? ' — CRASH LOOP' : ''}`);
  s.timer = setTimeout(() => {
    s.timer = null;
    start(id);
  }, plan.delayMs);
}

function stopService(id, reason) {
  const s = state.get(id);
  if (s.timer) clearTimeout(s.timer);
  s.timer = null;
  if (s.pid) {
    log(`stopping ${id} (pid ${s.pid}): ${reason}`);
    killTree(s.pid);
  }
}

function restartService(id, reason) {
  const s = state.get(id);
  if (!s) return;
  if (s.pid) {
    // Kill; the exit handler schedules the restart through the normal path.
    stopService(id, reason);
  } else if (!s.timer) {
    start(id);
  }
}

async function healthTick() {
  for (const s of state.values()) {
    if (!s.proc || !s.svc.health) continue;
    const r = await answers(`http://127.0.0.1:${s.svc.port}${s.svc.health}`);
    s.lastHealth = { at: ts(), ...r };
    if (r.ok) {
      s.lastAnsweredAt = Date.now();
      s.state = 'running';
      continue;
    }
    if (s.state === 'running') s.state = 'not-answering';
    if (shouldRestartForSilence(s.lastAnsweredAt, s.startedAt)) {
      log(`${s.svc.id} has not answered ${s.svc.health} for too long (${r.error ?? `HTTP ${r.httpStatus}`}); restarting it`);
      restartService(s.svc.id, 'not answering');
    }
  }
}

function writeStatus() {
  const doc = {
    supervisorPid: process.pid,
    boot: BOOT,
    root: ROOT,
    writtenAt: ts(),
    marketHours: inMarketHours(),
    withUi: WITH_UI,
    services: [...state.values()].map((s) => ({
      id: s.svc.id,
      name: s.svc.name,
      port: s.svc.port,
      pid: s.pid,
      state: s.state,
      uptimeSeconds: s.pid && s.startedAt ? Math.round((Date.now() - s.startedAt) / 1000) : null,
      restarts: s.restarts,
      lastExit: s.lastExit,
      lastHealth: s.lastHealth,
      note: s.note,
    })),
  };
  const tmp = `${STATUS}.tmp`;
  writeFileSync(tmp, JSON.stringify(doc, null, 2));
  renameSync(tmp, STATUS);
}

function controlTick() {
  if (!existsSync(CONTROL)) return;
  let req = null;
  try {
    req = JSON.parse(readFileSync(CONTROL, 'utf8'));
  } catch {
    // Malformed request: drop it.
  }
  try {
    unlinkSync(CONTROL);
  } catch {
    // Already gone.
  }
  if (!req) return;
  if (req.action === 'stop') {
    void shutdown('stop requested');
  } else if (req.action === 'restart' && req.service) {
    const s = state.get(req.service);
    if (!s) return log(`restart refused: no service named ${req.service}`);
    if (inMarketHours() && !req.force) {
      s.note = 'restart refused during market hours (08:45-15:40 IST); repeat with --force if it is really needed';
      return log(`restart of ${req.service} refused during market hours (no --force)`);
    }
    s.attempt = 0;
    log(`restart of ${req.service} requested`);
    restartService(req.service, 'restart requested');
  }
}

async function shutdown(reason) {
  if (stopping) return;
  stopping = true;
  log(`shutting down: ${reason}`);
  // Reverse order: the API goes before the bridge it reads from.
  for (const s of [...state.values()].reverse()) {
    s.state = 'stopped';
    stopService(s.svc.id, reason);
  }
  writeStatus();
  releaseLock();
  setTimeout(() => process.exit(0), 1_500);
}

// ---------------------------------------------------------------- preflight

async function waitForTcp(host, p, totalMs) {
  const deadline = Date.now() + totalMs;
  while (Date.now() < deadline) {
    const ok = await new Promise((done) => {
      const sock = net.connect({ host, port: p });
      sock.setTimeout(2_000, () => (sock.destroy(), done(false)));
      sock.once('connect', () => (sock.destroy(), done(true)));
      sock.once('error', () => done(false));
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 3_000));
  }
  return false;
}

function dhanTokenNote() {
  const token = fileEnv.DHAN_ACCESS_TOKEN;
  if (!token) return 'no DHAN_ACCESS_TOKEN in .env — the feed will wait for `npm run dhan:login`';
  try {
    const exp = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp * 1000;
    const mins = Math.floor((exp - Date.now()) / 60_000);
    if (mins <= 0) return 'the Dhan token in .env has EXPIRED — run `npm run dhan:login`; the feed waits until you do';
    return `Dhan token valid for ${Math.floor(mins / 60)}h ${mins % 60}m${mins < 180 ? ' — renew it soon with `npm run dhan:login`' : ''}`;
  } catch {
    return 'Dhan token present (expiry unreadable)';
  }
}

async function main() {
  if (!acquireLock()) process.exit(1);
  process.on('exit', releaseLock);

  const missing = SERVICES.flatMap((s) => s.requires.map((r) => (r.includes(':') || r.startsWith('/') ? r : join(ROOT, r)))).filter((p) => !existsSync(p));
  if (missing.length) {
    console.error(`Not built (missing):\n  ${missing.join('\n  ')}\nRun: npm run prod:build${WITH_UI ? ' -- --with-ui' : ''}`);
    releaseLock();
    process.exit(1);
  }

  // If an earlier supervisor (this boot) died but its children did not, they
  // still hold the ports. They are OURS - recorded in status.json by that
  // supervisor - so stop them rather than refusing forever.
  try {
    const prev = JSON.parse(readFileSync(STATUS, 'utf8'));
    if (prev.boot === BOOT && prev.supervisorPid !== process.pid && !pidAlive(prev.supervisorPid)) {
      for (const s of prev.services ?? []) {
        if (s.pid && pidAlive(s.pid)) {
          log(`stopping ${s.id} (pid ${s.pid}) left running by supervisor ${prev.supervisorPid}, which is gone`);
          killTree(s.pid);
        }
      }
      await new Promise((r) => setTimeout(r, 2_000));
    }
  } catch {
    // No earlier status: nothing to reclaim.
  }

  const taken = [];
  for (const s of SERVICES) if (await portTaken(s.port)) taken.push(`${s.id} :${s.port}`);
  if (taken.length) {
    console.error(
      `Refusing to start: these ports are already in use, so another copy (or the dev stack, npm run start:all) is running:\n  ${taken.join('\n  ')}\n` +
        'Stop that first. This supervisor never kills processes it did not start.',
    );
    releaseLock();
    process.exit(1);
  }

  // Postgres holds all trading state. The local database is the Docker
  // container from infra/docker (scripts/ensure-postgres.mjs starts it, the
  // same step start:all uses). After a reboot Docker Desktop may still be
  // starting, so keep trying for up to 10 minutes rather than giving up.
  const pgDeadline = Date.now() + 10 * 60_000;
  for (;;) {
    const r = spawnSync(NODE, [join(ROOT, 'scripts', 'ensure-postgres.mjs')], { cwd: ROOT, encoding: 'utf8' });
    if (r.status === 0) break;
    if (Date.now() > pgDeadline) {
      console.error(`Postgres is not available after 10 minutes; not starting.\n${(r.stdout ?? '') + (r.stderr ?? '')}`);
      releaseLock();
      process.exit(1);
    }
    log(`Postgres not ready yet (${((r.stderr || r.stdout || '').trim().split('\n').pop() || 'no answer').slice(0, 160)}); retrying in 30 s`);
    await new Promise((res) => setTimeout(res, 30_000));
  }
  const dbUrl = setting('DATABASE_URL', '');
  const m = /@([^:/?]+)(?::(\d+))?\//.exec(dbUrl);
  if (m && !(await waitForTcp(m[1], Number(m[2] ?? 5432), 60_000))) {
    console.error('Postgres did not answer; not starting. Trading state lives there.');
    releaseLock();
    process.exit(1);
  }
  // Same as start:all: apply pending migrations to a LOCAL database before
  // anything that reads it starts. --no-migrate skips it.
  if (!NO_MIGRATE && m && ['localhost', '127.0.0.1', '::1'].includes(m[1])) {
    log('applying pending Prisma migrations (local database)');
    const mig = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'migrate:deploy', '-w', '@startova/database'], {
      cwd: ROOT,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    appendLog('supervisor', (mig.stdout ?? '') + (mig.stderr ?? ''));
    if (mig.status !== 0) {
      console.error('Prisma migrations failed; not starting. See .logs/runtime/supervisor.log.');
      releaseLock();
      process.exit(1);
    }
  }
  log(dhanTokenNote());

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(sig, () => void shutdown(sig));

  // The bridge first: everything else reads market data from it. Wait for it
  // to answer (it downloads the scrip master), but not forever — the others
  // start regardless and wait on their own.
  start('live-feed');
  const feed = state.get('live-feed');
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline && !stopping) {
    const r = await answers(`http://127.0.0.1:${feed.svc.port}/health`);
    if (r.ok) {
      feed.lastAnsweredAt = Date.now();
      feed.state = 'running';
      log(`live-feed answering (${r.verdict ?? 'ok'})`);
      break;
    }
    await new Promise((r2) => setTimeout(r2, 3_000));
  }
  for (const s of SERVICES) if (s.id !== 'live-feed') start(s.id);

  setInterval(() => void healthTick().catch((e) => log(`health tick failed: ${e}`)), HEALTH_EVERY_MS);
  setInterval(() => {
    try {
      controlTick();
      writeStatus();
    } catch (e) {
      log(`status/control tick failed: ${e}`);
    }
  }, 2_000);
  writeStatus();
  log(`supervising ${SERVICES.length} service(s); logs in ${LOG_DIR}`);
}

main().catch((err) => {
  console.error(err);
  releaseLock();
  process.exit(1);
});
