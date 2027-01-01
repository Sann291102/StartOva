import { spawn, execSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, createWriteStream, writeFileSync, readFileSync, readSync, openSync, closeSync, fstatSync } from 'node:fs';
import { resolve, join } from 'node:path';
import * as http from 'node:http';
import net from 'node:net';
import os from 'node:os';

const ROOT = resolve(process.cwd());
if (process.platform === 'win32' && !process.env.PATH.includes('D:\\Tools\\cloudflared')) {
  process.env.PATH = `${process.env.PATH};D:\\Tools\\cloudflared`;
}
const sentinelVenv = join(ROOT, 'services', 'sentinel-py', '.venv', 'Scripts');
if (existsSync(sentinelVenv) && !process.env.PATH.includes(sentinelVenv)) {
  process.env.PATH = `${sentinelVenv};${process.env.PATH}`;
}
const LOGS_DIR = join(ROOT, '.logs');
if (!existsSync(LOGS_DIR)) {
  mkdirSync(LOGS_DIR, { recursive: true });
}

// 1. Clean up any existing listeners on our ports
function killExistingProcesses() {
  console.log('[CLEANUP] Freeing ports and stopping existing tunnel/dev processes...');
  try {
    if (process.platform === 'win32') {
      try {
        execSync('taskkill /F /IM cloudflared.exe /T', { stdio: 'ignore' });
      } catch {}
      try {
        execSync('taskkill /F /IM stripe.exe /T', { stdio: 'ignore' });
      } catch {}
      const targetPorts = [3000, 3001, 4000, 4010, 4011, 4020, 4600];
      const netstatOutput = execSync('netstat -ano', { encoding: 'utf8' });
      const pidsToKill = new Set();
      for (const line of netstatOutput.split('\n')) {
        for (const port of targetPorts) {
          if (line.match(new RegExp(`[:.]${port}\\s`))) {
            const parts = line.trim().split(/\s+/);
            const pid = Number(parts[parts.length - 1]);
            if (pid && pid > 4 && pid !== process.pid) {
              pidsToKill.add(pid);
            }
          }
        }
      }
      for (const pid of pidsToKill) {
        try {
          execSync(`taskkill /F /PID ${pid} /T`, { stdio: 'ignore' });
        } catch {}
      }
    }
  } catch (err) {
    // ignore
  }
}

const SERVICES = [
  {
    name: 'Live Feed (Market Data)',
    id: 'market-data',
    cmd: 'npm',
    args: ['run', 'dev:market-data'],
    port: 4600,
    healthPath: '/health',
    tunnel: false,
  },
  {
    name: 'API Backend',
    id: 'api',
    cmd: 'npm',
    args: ['run', 'dev:api'],
    port: 4000,
    healthPath: '/health',
    tunnel: false,
  },
  {
    name: 'Sentinel AI Service',
    id: 'sentinel',
    cmd: 'npm',
    args: ['run', 'dev:sentinel'],
    port: 4010,
    healthPath: '/health',
    tunnel: false,
  },
  {
    name: 'Sentinel Python',
    id: 'sentinel-py',
    cmd: 'npm',
    args: ['run', 'dev:sentinel-py'],
    port: 4011,
    // FastAPI/uvicorn service, not a Nest health controller — a bound port is
    // the readiness signal available here.
    healthPath: null,
    tunnel: false,
  },
  {
    name: 'StartOva AI Assistant',
    id: 'startova-ai',
    cmd: 'npm',
    args: ['run', 'dev:ai'],
    port: 4020,
    healthPath: '/health',
    tunnel: false,
  },
  {
    name: 'Web Frontend',
    id: 'web',
    cmd: 'npm',
    args: ['run', 'dev:web'],
    port: 3000,
    // Next dev has no dedicated health route; any HTTP response (even a 404
    // while a route compiles) proves the listener is up and not crashed.
    healthPath: '/',
    tunnel: true,
  },
  {
    name: 'Admin Portal',
    id: 'admin',
    cmd: 'npm',
    args: ['run', 'dev:admin'],
    port: 3001,
    healthPath: '/health',
    tunnel: true,
  },
];

/**
 * Every service gets this long to bind its port and answer a health check
 * before startup is declared a failure. Generous because `dev:api` and the
 * Next apps compile TypeScript on first run — the exact case that used to
 * fail silently (37 compile errors, process exits, banner prints anyway).
 */
const READY_TIMEOUT_MS = 120_000;
const POLL_INTERVAL_MS = 500;

const processes = [];
const tunnelUrls = {};
/** @type {Map<string, { ready: boolean; failed: boolean; exitCode: number | null; exitSignal: string | null }>} */
const serviceState = new Map();

function startService(svc) {
  const logPath = join(LOGS_DIR, `${svc.id}.log`);
  const logStream = createWriteStream(logPath, { flags: 'w' });
  console.log(`[STARTING] ${svc.name} on port ${svc.port}...`);

  const env = { ...process.env, FORCE_COLOR: '1' };
  if (!env.TELEMETRY_INGEST_URL) {
    env.TELEMETRY_INGEST_URL = 'http://127.0.0.1:4000';
  }
  const proc = spawn(svc.cmd, svc.args, {
    cwd: ROOT,
    shell: true,
    env,
  });

  const state = { ready: false, failed: false, exitCode: null, exitSignal: null };
  serviceState.set(svc.id, state);

  proc.stdout.pipe(logStream);
  proc.stderr.pipe(logStream);

  proc.on('error', (err) => {
    console.error(`[ERROR] ${svc.name}: ${err.message}`);
    state.failed = true;
  });

  proc.on('exit', (code, signal) => {
    state.exitCode = code;
    state.exitSignal = signal;
    if (!state.ready && (code !== 0 || signal)) {
      // Exiting before it ever became ready is exactly the failure mode this
      // launcher used to hide: it kept spawning the rest and printed a banner
      // with a URL for a process that was already dead.
      state.failed = true;
    } else if (code !== null && code !== 0) {
      console.log(`[WARN] ${svc.name} exited with code: ${code}`);
    }
  });

  processes.push({ name: svc.name, proc });
  return proc;
}

/** Read the last `n` lines of a log file without loading the whole thing. */
function tailLog(logPath, n = 25) {
  try {
    const fd = openSync(logPath, 'r');
    const size = fstatSync(fd).size;
    const readSize = Math.min(size, 64 * 1024);
    const buf = Buffer.alloc(readSize);
    readSync(fd, buf, 0, readSize, size - readSize);
    closeSync(fd);
    const lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean);
    return lines.slice(-n);
  } catch {
    return [];
  }
}

/** True once something is listening on `port` on 127.0.0.1. */
function isPortOpen(port, timeoutMs = 1500) {
  return new Promise((resolvePromise) => {
    const socket = new net.Socket();
    const done = (ok) => {
      socket.destroy();
      resolvePromise(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, '127.0.0.1');
  });
}

/** True if an HTTP request to `path` on `port` gets ANY response — proves a
 *  live, non-crashed listener, not just an OS-level accept queue. */
function httpRespondsOk(port, path, timeoutMs = 2000) {
  return new Promise((resolvePromise) => {
    const req = http.get({ host: '127.0.0.1', port, path, timeout: timeoutMs }, (res) => {
      res.resume();
      resolvePromise(res.statusCode !== undefined && res.statusCode < 500);
    });
    req.on('timeout', () => {
      req.destroy();
      resolvePromise(false);
    });
    req.on('error', () => resolvePromise(false));
  });
}

/**
 * Poll until the service is genuinely ready (port bound, health check
 * passing) or genuinely dead (process exited) or the timeout elapses. This is
 * the fix for the actual bug reported: the previous version never checked
 * ANY of these three things and printed the banner regardless.
 */
async function waitUntilReady(svc) {
  const state = serviceState.get(svc.id);
  const deadline = Date.now() + READY_TIMEOUT_MS;

  while (Date.now() < deadline) {
    // A nonzero exit / signal is a real crash — fail fast. A clean `code 0`
    // exit is NOT: on Windows, `npm run <script>` spawned with shell:true can
    // hand off to a nested node process and return 0 itself while the real
    // dev server keeps running under that child. Only `state.failed` (set by
    // the exit handler using this same rule) is treated as fatal here — a
    // bare `exitCode !== null` check previously flagged that handoff as a
    // dead service even while Next was mid-compile and about to bind the
    // port, which is the false "Admin Portal — FAILED" seen in testing.
    if (state.failed) {
      return { ready: false, reason: `process exited (code ${state.exitCode}, signal ${state.exitSignal})` };
    }

    const portOpen = await isPortOpen(svc.port);
    if (portOpen) {
      if (!svc.healthPath) {
        state.ready = true;
        return { ready: true };
      }
      const healthy = await httpRespondsOk(svc.port, svc.healthPath);
      if (healthy) {
        state.ready = true;
        return { ready: true };
      }
    }

    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  if (state.failed) {
    return { ready: false, reason: `process exited (code ${state.exitCode}, signal ${state.exitSignal})` };
  }
  return { ready: false, reason: `did not become ready within ${READY_TIMEOUT_MS / 1000}s` };
}

async function startCloudflareTunnel(svc, maxRetries = 2) {
  const logPath = join(LOGS_DIR, `tunnel-${svc.id}.log`);

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const label = maxRetries > 1 ? ` (attempt ${attempt}/${maxRetries})` : '';
    console.log(`[TUNNEL] Creating Cloudflare tunnel for ${svc.name} (: ${svc.port})${label}...`);
    writeFileSync(logPath, '');

    const proc = spawn('cloudflared', ['tunnel', '--logfile', logPath, '--url', `http://localhost:${svc.port}`], {
      shell: false,
      env: process.env,
    });

    let exited = false;
    let exitCode = null;
    let exitSignal = null;
    let stderrBuf = '';

    proc.stderr?.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 2048) stderrBuf = stderrBuf.slice(-2048);
    });

    proc.on('error', (err) => {
      console.warn(`[TUNNEL ERROR] Cloudflare tunnel for ${svc.name} failed: ${err.message}`);
      exited = true;
    });

    proc.on('exit', (code, signal) => {
      exited = true;
      exitCode = code;
      exitSignal = signal;
    });

    processes.push({ name: `tunnel-${svc.id}`, proc });

    // Poll log file for tunnel URL (up to 30s per attempt, failing fast on early exit)
    const maxAttempts = 60; // 30 seconds
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try {
        if (existsSync(logPath)) {
          const content = readFileSync(logPath, 'utf8');
          const match = content.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
          if (match) {
            const url = match[0];
            tunnelUrls[svc.id] = url;
            console.log(`[TUNNEL READY] ${svc.name} -> ${url}`);
            return url;
          }
        }
      } catch {}

      if (exited) {
        const detail = stderrBuf.trim() ? `: ${stderrBuf.trim().split(/\r?\n/).slice(-2).join(' | ')}` : '';
        console.warn(`[TUNNEL EXIT] Cloudflare tunnel for ${svc.name} exited early (code ${exitCode}, signal ${exitSignal})${detail}`);
        break;
      }
    }

    if (!exited) {
      console.warn(`[TUNNEL TIMEOUT] Could not retrieve tunnel URL for ${svc.name} within 30s.`);
      try { proc.kill(); } catch {}
    }

    if (attempt < maxRetries) {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  return null;
}

const STRIPE_HANDLED_EVENTS = [
  'customer.created',
  'customer.updated',
  'payment_intent.created',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'payment_method.attached',
  'payment_method.detached',
  'setup_intent.succeeded',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.closed',
  'invoice.paid',
  'invoice.payment_failed',
  'customer.subscription.updated',
  'customer.subscription.deleted',
].join(',');

function readEnvFlag(key) {
  if (process.env[key]) return process.env[key];
  const envPath = join(ROOT, '.env');
  if (!existsSync(envPath)) return null;
  for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    if (line.slice(0, eq).trim() !== key) continue;
    return line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return null;
}

function isLocalDatabaseUrl() {
  const url = readEnvFlag('DATABASE_URL');
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

/** The Stripe CLI: the copy in .stripe-cli if there is one, otherwise the `stripe` installed on PATH. */
function findStripeCli() {
  const windows = process.platform === 'win32';
  const local = join(ROOT, '.stripe-cli', windows ? 'stripe.exe' : 'stripe');
  if (existsSync(local)) return { cmd: local, shell: false };
  // npm installs a `stripe.cmd` on Windows, which only a shell can start.
  const found = spawnSync('stripe', ['--version'], { shell: windows, stdio: 'ignore' }).status === 0;
  return found ? { cmd: 'stripe', shell: windows } : null;
}

/**
 * Stripe cannot reach localhost, so without this listener a test payment is
 * taken but its order stays "processing" and no access is given.
 * Returns the line for the status banner, or null when test billing is off.
 */
async function startStripeWebhookListener() {
  const mode = (readEnvFlag('STRIPE_MODE') || 'test').toLowerCase();
  const secretKey = readEnvFlag('STRIPE_SECRET_KEY') || '';
  if (mode !== 'test' || !secretKey.startsWith('sk_test_')) return null;

  const cli = findStripeCli();
  if (!cli) {
    console.warn('[WARN] Stripe CLI not found, so test payments will stay "processing". Install it with `npm i -g @stripe/cli`, then run `stripe login`.');
    return 'NOT RUNNING (Stripe CLI not found): test payments will stay "processing"';
  }

  console.log('[STRIPE] Starting test-mode webhook listener -> http://127.0.0.1:4000/stripe/webhook...');
  const logPath = join(LOGS_DIR, 'stripe-listen.log');
  writeFileSync(logPath, '');
  const logStream = createWriteStream(logPath, { flags: 'a' });

  const proc = spawn(
    cli.cmd,
    ['listen', '--events', STRIPE_HANDLED_EVENTS, '--forward-to', 'http://127.0.0.1:4000/stripe/webhook'],
    { cwd: ROOT, shell: cli.shell, env: process.env },
  );
  proc.stdout?.pipe(logStream);
  proc.stderr?.pipe(logStream);
  processes.push({ name: 'stripe-listen', proc });

  let exited = false;
  proc.on('exit', () => {
    exited = true;
  });

  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (exited) break;
    if (existsSync(logPath)) {
      const text = readFileSync(logPath, 'utf8');
      if (text.includes('Ready!')) {
        console.log('[READY] Stripe CLI listener — forwarding test webhooks to http://127.0.0.1:4000/stripe/webhook');
        return 'READY';
      }
    }
  }
  console.warn('[WARN] Stripe CLI listener did not start — check .logs/stripe-listen.log (run `stripe login` if unauthenticated).');
  return 'NOT RUNNING (see .logs/stripe-listen.log): test payments will stay "processing"';
}

/**
 * Refuse to run while the production runtime (npm run prod:start) is up.
 * This launcher's cleanup force-kills whatever holds ports 3000-4600, which
 * would kill the supervised trading services, and the supervisor would then
 * fight it for the same ports.
 */
function refuseIfRuntimeRunning() {
  const lockPath = join(ROOT, '.runtime', 'supervisor.lock');
  if (!existsSync(lockPath)) return;
  try {
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const boot = Math.round((Date.now() / 1000 - os.uptime()) / 60);
    if (lock.boot !== boot) return;
    process.kill(lock.pid, 0);
    console.error(
      `[STARTUP REFUSED] The StartOva production runtime is running (supervisor pid ${lock.pid}). ` +
        'Check it with `npm run prod:status`; stop it with `npm run prod:stop` before using start:all.',
    );
    process.exit(1);
  } catch {
    // Stale or unreadable lock: the runtime is not running.
  }
}

async function main() {
  refuseIfRuntimeRunning();
  console.log('====================================================');
  console.log('       StartOva Full Stack & Cloudflare Launcher      ');
  console.log('====================================================\n');

  // The API and Sentinel Python both need Postgres at boot and exit if it is
  // down. Start the Docker container (if needed) and wait for it BEFORE
  // spawning anything — see scripts/ensure-postgres.mjs.
  const db = spawnSync('node', ['scripts/ensure-postgres.mjs'], { cwd: ROOT, stdio: 'inherit' });
  if (db.status !== 0) {
    console.error('[STARTUP FAILED] Postgres is not available. Fix the message above and re-run.');
    process.exit(1);
  }

  if (isLocalDatabaseUrl()) {
    console.log('[DB] Applying pending Prisma migrations to local database...');
    // npm -w runs Prisma from packages/database, where it only looks for a
    // .env beside that package — never the root .env, which is the single
    // source of truth. Hand it the DATABASE_URL we just read from the root.
    const mig = spawnSync('npm', ['run', 'migrate:deploy', '-w', '@startova/database'], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: true,
      env: { ...process.env, DATABASE_URL: readEnvFlag('DATABASE_URL') },
    });
    if (mig.status !== 0) {
      console.error('\n[STARTUP FAILED] Prisma migrations failed. Fix the error above and re-run.');
      process.exit(1);
    }
  }

  // Rebuild any workspace package (@startova/types, @startova/database,
  // @startova/ai-core, @startova/market-data) whose dist/ is behind its src/,
  // BEFORE any service starts — see scripts/ensure-fresh-packages.mjs for why
  // this exists. Running it here, ahead of killExistingProcesses/spawn, means
  // a rebuild never races a sibling service that already loaded the Prisma
  // Client into memory (the Windows EPERM failure mode this launcher used to
  // be able to hit).
  console.log('[PREBUILD] Checking workspace packages are up to date...\n');
  const prebuild = spawnSync('node', ['scripts/ensure-fresh-packages.mjs'], { cwd: ROOT, stdio: 'inherit', shell: true });
  if (prebuild.status !== 0) {
    console.error('\n[STARTUP FAILED] A workspace package failed to build. Fix the error above and re-run.');
    process.exit(1);
  }
  console.log('');

  killExistingProcesses();

  // Give 1 second for ports to clear
  await new Promise((r) => setTimeout(r, 1000));

  // Start all server services
  for (const svc of SERVICES) {
    startService(svc);
  }

  console.log('\n[WAITING] Verifying each service is actually listening and healthy...\n');

  const readiness = await Promise.all(
    SERVICES.map(async (svc) => {
      const result = await waitUntilReady(svc);
      if (result.ready) {
        console.log(`[READY] ${svc.name} — listening on ${svc.port}${svc.healthPath ? ` (${svc.healthPath} OK)` : ''}`);
      } else {
        console.error(`[FAILED] ${svc.name} — ${result.reason}`);
      }
      return { svc, ...result };
    }),
  );

  const failedServices = readiness.filter((r) => !r.ready);

  // Only tunnel services that actually came up — a tunnel to a dead port is
  // just a second place to hide the same failure.
  let stripeListener = null;
  if (serviceState.get('api')?.ready) {
    stripeListener = await startStripeWebhookListener();
  }
  console.log('\n[WAITING] Starting Cloudflare tunnels for public endpoints...\n');
  const tunnelServices = SERVICES.filter((s) => s.tunnel && serviceState.get(s.id)?.ready);
  for (const svc of tunnelServices) {
    await startCloudflareTunnel(svc);
  }

  // Save tunnels mapping
  writeFileSync(join(LOGS_DIR, 'tunnels.json'), JSON.stringify(tunnelUrls, null, 2));

  console.log('\n====================================================');
  console.log('           STARTOVA SERVER & TUNNEL STATUS            ');
  console.log('====================================================');
  for (const svc of SERVICES) {
    const state = serviceState.get(svc.id);
    if (state?.ready) {
      const tunnel = svc.tunnel
        ? (tunnelUrls[svc.id] || `(Tunnel unavailable — check .logs/tunnel-${svc.id}.log)`)
        : '(Internal Service)';
      console.log(`* ${svc.name} — READY`);
      console.log(`  Local:     http://localhost:${svc.port}`);
      console.log(`  Tunnel:    ${tunnel}`);
    } else {
      console.log(`* ${svc.name} — FAILED`);
    }
    console.log('----------------------------------------------------');
  }
  if (stripeListener) {
    console.log(`* Stripe test payments — ${stripeListener}`);
    console.log('----------------------------------------------------');
  }

  if (failedServices.length > 0) {
    console.error(`\n[STARTUP FAILED] ${failedServices.length} service(s) did not come up cleanly:\n`);
    for (const { svc, reason } of failedServices) {
      const logPath = join(LOGS_DIR, `${svc.id}.log`);
      console.error(`--- ${svc.name} (${reason}) — last lines of ${logPath} ---`);
      for (const line of tailLog(logPath)) console.error(`  ${line}`);
      console.error('');
    }
    console.error(`All logs saved to: ${LOGS_DIR}`);
    console.error('Stopping any services that did start...');
    killExistingProcesses();
    // Explicit exit, not exitCode: healthy sibling services keep long-running
    // child handles open (shell:true spawns), which would otherwise hold the
    // event loop and hang `npm run start:all` instead of returning non-zero.
    process.exit(1);
  }

  console.log(`All logs saved to: ${LOGS_DIR}`);
  console.log('Press Ctrl+C to stop all servers and tunnels.');
  console.log('====================================================\n');
}

process.on('SIGINT', () => {
  console.log('\nStopping all processes and tunnels...');
  killExistingProcesses();
  process.exit(0);
});

process.on('SIGTERM', () => {
  killExistingProcesses();
  process.exit(0);
});

main();
