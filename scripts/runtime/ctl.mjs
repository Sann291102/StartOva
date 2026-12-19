#!/usr/bin/env node
/**
 * Talk to the running StartOva supervisor from any terminal.
 *
 *   node scripts/runtime/ctl.mjs status
 *   node scripts/runtime/ctl.mjs stop
 *   node scripts/runtime/ctl.mjs restart <service> [--force]
 *
 * Requests are files the supervisor picks up within two seconds; nothing here
 * signals or kills a process directly, EXCEPT `stop` when the supervisor itself
 * is gone (crashed, or the machine slept through it): then it stops the
 * service processes that supervisor recorded as its own children in
 * status.json, and nothing else.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// STARTOVA_RUNTIME_DIR first; the pre-StartOva TRADEW_RUNTIME_DIR is still honoured.
const RUNTIME_DIR = process.env.STARTOVA_RUNTIME_DIR || process.env.TRADEW_RUNTIME_DIR || join(ROOT, '.runtime');
const LOCK = join(RUNTIME_DIR, 'supervisor.lock');
const STATUS = join(RUNTIME_DIR, 'status.json');
const CONTROL = join(RUNTIME_DIR, 'control.json');

/** This boot, to the minute: a PID from before a reboot is not ours. */
const BOOT = Math.round((Date.now() / 1000 - os.uptime()) / 60);

const read = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};
const alive = (pid) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
const supervisor = () => {
  const lock = read(LOCK);
  return lock && lock.boot === BOOT && alive(lock.pid) ? lock : null;
};

function age(iso) {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 120 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
}

function status() {
  const sup = supervisor();
  const doc = read(STATUS);
  if (!sup) {
    console.log('StartOva runtime: NOT RUNNING' + (doc ? ` (last status written ${age(doc.writtenAt)})` : ''));
    if (!doc) return 1;
  } else {
    console.log(`StartOva runtime: running (supervisor pid ${sup.pid}, since ${sup.startedAt})${doc?.marketHours ? ' — market hours' : ''}`);
  }
  if (!doc) return 0;
  for (const s of doc.services) {
    const health = s.lastHealth ? `${s.lastHealth.ok ? 'answering' : 'NOT answering'}${s.lastHealth.verdict ? ` (${s.lastHealth.verdict})` : ''} ${age(s.lastHealth.at)}` : 'no health check yet';
    const up = s.uptimeSeconds != null ? `up ${Math.round(s.uptimeSeconds / 60)}m` : '';
    console.log(
      `  ${s.id.padEnd(12)} ${String(s.state).padEnd(14)} :${s.port}  pid ${String(s.pid ?? '-').padEnd(6)} ${up.padEnd(10)} restarts ${s.restarts}  ${health}` +
        (s.note ? `\n               note: ${s.note}` : '') +
        (s.lastExit ? `\n               last exit: code ${s.lastExit.code} at ${s.lastExit.at} after ${s.lastExit.upSeconds}s` : ''),
    );
  }
  return sup ? 0 : 1;
}

async function stop() {
  const sup = supervisor();
  if (sup) {
    writeFileSync(CONTROL, JSON.stringify({ action: 'stop', at: new Date().toISOString() }));
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if (!supervisor()) {
        console.log('StartOva runtime stopped.');
        return 0;
      }
      await new Promise((r) => setTimeout(r, 1_000));
    }
    console.error('The supervisor did not stop within 30 s.');
    return 1;
  }
  // Supervisor gone: stop only the children it recorded.
  const doc = read(STATUS);
  // Only PIDs recorded in THIS boot; after a reboot those numbers belong to
  // other programs.
  const orphans = doc?.boot === BOOT ? (doc.services ?? []).filter((s) => s.pid && alive(s.pid)) : [];
  if (!orphans.length) {
    console.log('StartOva runtime is not running.');
    if (existsSync(LOCK)) unlinkSync(LOCK);
    return 0;
  }
  for (const s of orphans) {
    console.log(`stopping orphaned ${s.id} (pid ${s.pid}) left by a supervisor that is no longer running`);
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(s.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(s.pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
  }
  if (existsSync(LOCK)) unlinkSync(LOCK);
  return 0;
}

function restart(service, force) {
  if (!service) {
    console.error('Usage: npm run prod:restart -- <service> [--force]');
    return 1;
  }
  if (!supervisor()) {
    console.error('StartOva runtime is not running.');
    return 1;
  }
  writeFileSync(CONTROL, JSON.stringify({ action: 'restart', service, force, at: new Date().toISOString() }));
  console.log(`restart of ${service} requested${force ? ' (forced)' : ''}. Check: npm run prod:status`);
  return 0;
}

const [cmd, arg] = process.argv.slice(2);
const force = process.argv.includes('--force');
const code = cmd === 'status' ? status() : cmd === 'stop' ? await stop() : cmd === 'restart' ? restart(arg, force) : (console.log('usage: status | stop | restart <service> [--force]'), 1);
process.exit(code);
