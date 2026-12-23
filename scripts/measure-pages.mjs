#!/usr/bin/env node
/**
 * Measures the website, and takes pictures of it, on a RUNNING isolated stack.
 *
 *   node scripts/measure-pages.mjs --out <private folder> [--web http://localhost:3200]
 *        [--api http://localhost:4200] [--mode speed|pictures] [--pages /news,/settings] [--runs 3] [--jobs 2]
 *
 * speed      per page: main content (LCP), movement (CLS), the slowest answer to a click or
 *            key, the longest blocking task, script size, elements. Every run has a new browser
 *            context, so nothing comes from a cache. Written to speed.json.
 * pictures   each page at 1536, 768 and 390 wide, in light, dark and high contrast.
 *
 * It signs up its own throwaway @example.com person and refuses any server that is not on
 * this machine. The output belongs in a private folder, not in this repository.
 */
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const text = { type: 'string' };
const { values: args } = parseArgs({ options: { out: text, web: text, api: text, mode: text, pages: text, runs: text, jobs: text } });
const WEB = args.web ?? 'http://localhost:3200';
const API = args.api ?? 'http://localhost:4200';
const SPEED = (args.mode ?? 'speed') === 'speed';
const RUNS = Number(args.runs ?? 3);
const JOBS = Number(args.jobs ?? (SPEED ? 2 : 4));
if (!args.out) throw new Error('--out <private folder> is required');
for (const u of [WEB, API]) if (!['localhost', '127.0.0.1'].includes(new URL(u).hostname)) throw new Error(`${u} is not on this machine`);
mkdirSync(args.out, { recursive: true });

const PUBLIC = ['/', '/login', '/signup', '/reset', '/signed-out', '/legal/terms'];
const INSIDE = [
  '/dashboard', '/markets', '/trade', '/portfolio', '/intelligence', '/intelligence/plans', '/research', '/news', '/calendar',
  '/learning', '/learning/library', '/learning/strategies', '/learning/progress', '/backtesting', '/community', '/discipline',
  '/notifications', '/checkout', '/profile', '/settings', '/settings/about', '/settings/account', '/settings/appearance',
  '/settings/help', '/settings/how-to-use', '/settings/integrations', '/settings/legal', '/settings/notifications',
  '/settings/preferences', '/settings/privacy', '/settings/trading',
];
const pages = args.pages ? args.pages.split(',') : [...PUBLIC, ...INSIDE];

const { chromium } = createRequire(new URL('../tests/intelligence-e2e/package.json', import.meta.url))('@playwright/test');
function installedChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  if (process.platform !== 'win32') return undefined;
  const root = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
  const newest = readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort().pop();
  return path.join(root, newest, 'chrome-win64/chrome.exe');
}

const browser = await chromium.launch({ executablePath: installedChromium() });

/** Signs up through the form, like a person, and keeps the browser state for every later page. */
async function signUp() {
  const context = await browser.newContext({ viewport: { width: 1536, height: 864 } });
  const page = await context.newPage();
  const password = `Measure-${randomUUID().slice(0, 12)}9`;
  await page.goto(`${WEB}/?auth=signup#auth`);
  const form = page.locator('form').filter({ has: page.getByText('Confirm password') });
  await form.getByLabel('First name').fill('Test');
  await form.getByLabel('Last name').fill('Measure');
  await form.getByLabel('Email address').fill(`measure-${randomUUID().slice(0, 8)}@example.com`);
  await form.getByLabel('Password', { exact: true }).fill(password);
  await form.getByLabel('Confirm password').fill(password);
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('link', { name: /verification link/i }).click();
  await page.getByRole('heading', { name: 'Email verified' }).waitFor();
  const token = await page.evaluate(() => sessionStorage.getItem('startova_token') ?? localStorage.getItem('startova_token'));
  const limits = await fetch(`${API}/discipline/today`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ maxMinutes: 120, maxTrades: 5, maxLoss: 5000 }),
  });
  if (!limits.ok) throw new Error(`limits: ${limits.status} ${await limits.text()}`);
  const inTab = await page.evaluate(() => Object.entries(sessionStorage));
  const state = await context.storageState();
  await context.close();
  return { state, inTab };
}
const me = await signUp();

async function open(at) {
  const inside = !PUBLIC.includes(at);
  const context = await browser.newContext({
    viewport: { width: 1536, height: 864 },
    deviceScaleFactor: SPEED ? 1.25 : 1,
    reducedMotion: SPEED ? 'no-preference' : 'reduce',
    ...(inside ? { storageState: me.state } : {}),
  });
  if (inside) await context.addInitScript((entries) => entries.forEach(([k, v]) => sessionStorage.setItem(k, v)), me.inTab);
  await context.addInitScript(() => {
    const m = (window.__m = { lcp: 0, cls: 0, long: 0, input: 0 });
    const on = (type, f, more) => new PerformanceObserver((l) => l.getEntries().forEach(f)).observe({ type, buffered: true, ...more });
    on('largest-contentful-paint', (e) => { m.lcp = e.startTime; });
    on('layout-shift', (e) => { if (!e.hadRecentInput) m.cls += e.value; });
    on('longtask', (e) => { m.long = Math.max(m.long, e.duration); });
    on('event', (e) => { if (e.interactionId) m.input = Math.max(m.input, e.duration); }, { durationThreshold: 16 });
  });
  const page = await context.newPage();
  await page.goto(WEB + at, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  return { context, page };
}

async function speed(page) {
  const seen = await page.evaluate(() => {
    const scripts = performance.getEntriesByType('resource').filter((r) => r.name.startsWith(location.origin) && /\.js(\?|$)/.test(r.name));
    const { lcp, cls, long } = window.__m;
    return {
      landed: location.pathname, lcp, cls, long, dom: document.querySelectorAll('*').length,
      scriptKB: scripts.reduce((a, r) => a + r.encodedBodySize, 0) / 1024,
      chunks: scripts.map((r) => [r.name.split('/').pop(), Math.round(r.encodedBodySize / 1024)]).sort((a, b) => b[1] - a[1]),
    };
  });
  const search = page.locator('#topbar-search');
  if (await search.isVisible()) await search.click({ timeout: 3000 }).catch(() => {});
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  return { ...seen, input: await page.evaluate(() => window.__m.input) };
}

async function pictures(page, at) {
  for (const [width, height] of [[1536, 864], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark', 'high-contrast']) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(args.out, `${at.slice(1).replaceAll('/', '-') || 'landing'}.${width}.${theme}.png`) });
    }
  }
}

const queue = SPEED ? Array.from({ length: RUNS }, () => pages).flat() : [...pages];
const runs = {};
const failed = [];
await Promise.all(Array.from({ length: JOBS }, async () => {
  for (let at = queue.shift(); at; at = queue.shift()) {
    let context;
    try {
      const opened = await open(at);
      context = opened.context;
      if (SPEED) (runs[at] ??= []).push(await speed(opened.page));
      else await pictures(opened.page, at);
    } catch (e) {
      failed.push(`${at}: ${e.message.split('\n')[0]}`);
    } finally {
      await context?.close();
    }
  }
}));
await browser.close();

if (SPEED) {
  const table = {};
  for (const p of pages.filter((x) => runs[x])) {
    const of = (k) => runs[p].map((r) => r[k]).sort((a, b) => a - b)[Math.floor(runs[p].length / 2)];
    table[p] = {
      runs: runs[p].length, landed: runs[p][0].landed, lcp: Math.round(of('lcp')), cls: +of('cls').toFixed(4), input: Math.round(of('input')),
      longTask: Math.round(of('long')), scriptKB: Math.round(of('scriptKB')), dom: of('dom'), chunks: runs[p][0].chunks,
    };
  }
  writeFileSync(path.join(args.out, 'speed.json'), JSON.stringify({ at: new Date().toISOString(), note: 'This machine, no slow network, median of the runs', pages: table }, null, 1));
  console.table(Object.fromEntries(Object.entries(table).map(([k, { chunks: _, ...v }]) => [k, v])));
}
if (failed.length) {
  console.error(`failed:\n${failed.join('\n')}`);
  process.exitCode = 1;
}
