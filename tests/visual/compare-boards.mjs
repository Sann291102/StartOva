#!/usr/bin/env node
/**
 * Lays a page of the running app over its approved board and shows every difference.
 *
 *   node tests/visual/compare-boards.mjs --boards <design source folder> --out <private folder>
 *        [--web http://localhost:3200] [--only States] [--sizes 1536x864,768x1024,390x844]
 *   node tests/visual/compare-boards.mjs --boards <folder> --out <folder> --self-test
 *
 * Which page belongs to which board stands in screens.json beside this file. Both sides are
 * drawn at the same size in the same theme. Anything that moves (prices, times) is named under
 * "mask" there and covered on both sides. The result is one page, index.html, with board, app
 * and difference side by side. The boards are private: folder and report stay out of this
 * repository.
 *
 * --self-test proves that the tool sees: a board equals itself, and a shift of 4 px is found.
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';

const text = { type: 'string' };
const { values: args } = parseArgs({ options: { boards: text, out: text, web: text, only: text, sizes: text, state: text, 'self-test': { type: 'boolean' } } });
if (!args.boards || !args.out) throw new Error('--boards <design source folder> and --out <private folder> are required');
const WEB = args.web ?? 'http://localhost:3200';
const sizes = (args.sizes ?? '1536x864,768x1024,390x844').split(',').map((s) => s.split('x').map(Number));
const screens = JSON.parse(readFileSync(new URL('./screens.json', import.meta.url), 'utf8')).filter((s) => !args.only || args.only.split(',').includes(s.board));
mkdirSync(args.out, { recursive: true });

const { chromium } = createRequire(new URL('../intelligence-e2e/package.json', import.meta.url))('@playwright/test');
function installedChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  if (process.platform !== 'win32') return undefined;
  const root = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
  return path.join(root, readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort().pop(), 'chrome-win64/chrome.exe');
}

const server = http.createServer((req, res) => {
  const name = path.basename(decodeURIComponent(req.url.split('?')[0]));
  const file = name === 'support.js' ? path.join(args.boards, 'runtime/dc-runtime.js') : path.join(args.boards, 'project', name);
  if (!name || !existsSync(file)) { res.statusCode = 404; res.end(); return; }
  res.setHeader('content-type', name.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8');
  res.end(readFileSync(file));
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const BOARDS = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: installedChromium() });

async function picture(url, { theme, size, region, mask = [], css = '', ready, storage }) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce', ...(storage ? { storageState: storage } : {}) });
  try {
    // The board's own key, and the app's: it applies its stored theme after loading.
    await context.addInitScript((t) => {
      localStorage.setItem('so-theme', t);
      const own = JSON.parse(localStorage.getItem('startova-workspace-v1') ?? '{"state":{}}');
      localStorage.setItem('startova-workspace-v1', JSON.stringify({ ...own, state: { ...own.state, theme: t } }));
    }, theme);
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForSelector(ready ?? region);
    await page.evaluate((t) => { if (!document.querySelector('.so')) document.documentElement.setAttribute('data-theme', t); }, theme);
    await page.addStyleTag({ content: `html,body,.h-dvh{height:auto!important;min-height:100dvh;overflow:visible!important}*{caret-color:transparent!important}.fab,nextjs-portal{display:none!important}${css}${mask.length ? `${mask.join(',')}{background:#808080!important;color:transparent!important}` : ''}` });
    await page.waitForTimeout(700);
    return await page.locator(region).first().screenshot();
  } finally {
    await context.close();
  }
}

/** Counts the pixels that differ, after allowing for the soft edge of letters, and draws them. */
async function difference(a, b) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async ([left, right]) => {
      const load = async (data) => createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const [p, q] = await Promise.all([load(left), load(right)]);
      const w = Math.max(p.width, q.width);
      const h = Math.max(p.height, q.height);
      const pixels = (img) => { const c = new OffscreenCanvas(w, h).getContext('2d'); c.drawImage(img, 0, 0); return c.getImageData(0, 0, w, h).data; };
      const [x, y] = [pixels(p), pixels(q)];
      const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const g = canvas.getContext('2d');
      const out = g.createImageData(w, h);
      let wrong = 0;
      for (let i = 0; i < x.length; i += 4) {
        const far = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]), Math.abs(x[i + 3] - y[i + 3])) > 24;
        if (far) wrong += 1;
        out.data.set(far ? [230, 0, 90, 255] : [x[i], x[i + 1], x[i + 2], 50], i);
      }
      g.putImageData(out, 0, 0);
      return { percent: (wrong / (w * h)) * 100, sizes: [`${p.width}x${p.height}`, `${q.width}x${q.height}`], image: canvas.toDataURL('image/png').split(',')[1] };
    }, [a.toString('base64'), b.toString('base64')]);
  } finally {
    await page.close();
  }
}

const BOARD = { region: '.so main' };
let failed = false;
if (args['self-test']) {
  const at = { theme: 'dark', size: [1536, 864], ...BOARD };
  const url = `${BOARDS}/States.dc.html`;
  const [once, again, moved] = await Promise.all([picture(url, at), picture(url, at), picture(url, { ...at, css: '.so main > *{position:relative;left:4px}' })]);
  const same = (await difference(once, again)).percent;
  const shift = (await difference(once, moved)).percent;
  console.log(`the same board twice: ${same.toFixed(3)}% differs; moved by 4 px: ${shift.toFixed(3)}% differs`);
  failed = same !== 0 || shift < 0.5;
} else {
  const jobs = screens.flatMap((s) => (s.sizes ?? sizes).flatMap((size) => ['light', 'dark', 'high-contrast'].map((theme) => ({ ...s, size, theme }))));
  const rows = [];
  const work = [...jobs.entries()];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = work.shift(); job; job = work.shift()) {
      const [i, s] = job;
      const name = `${s.board}.${s.size[0]}.${s.theme}`;
      try {
        const [board, app] = await Promise.all([
          picture(`${BOARDS}/${s.board}.dc.html`, { theme: s.theme, size: s.size, ...BOARD, mask: s.boardMask }),
          picture(WEB + s.path, { theme: s.theme, size: s.app?.[s.size[0]] ?? s.size, region: s.region ?? 'main', mask: s.mask, css: s.css, storage: args.state }),
        ]);
        const d = await difference(board, app);
        writeFileSync(path.join(args.out, `${name}.board.png`), board);
        writeFileSync(path.join(args.out, `${name}.app.png`), app);
        writeFileSync(path.join(args.out, `${name}.diff.png`), Buffer.from(d.image, 'base64'));
        rows[i] = { name, percent: d.percent, sizes: d.sizes };
      } catch (e) {
        failed = true;
        rows[i] = { name, error: e.message.split('\n')[0] };
      }
    }
  }));
  for (const r of rows) console.log(r.error ? `${r.name}: ${r.error}` : `${r.name}: ${r.percent.toFixed(2)}% differs (board ${r.sizes[0]}, app ${r.sizes[1]})`);
  const cell = (r, k) => `<td><a href="${r.name}.${k}.png"><img loading="lazy" src="${r.name}.${k}.png" alt="${k}"></a></td>`;
  writeFileSync(path.join(args.out, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><title>Boards and app</title><style>body{font:14px system-ui;margin:20px}img{width:100%;border:1px solid #bbb}table{width:100%;table-layout:fixed}td,th{vertical-align:top;text-align:left;padding:4px}</style><h1>Boards and app</h1>${rows.map((r) => `<h2>${r.name}: ${r.error ?? `${r.percent.toFixed(2)}% differs`}</h2>${r.error ? '' : `<table><tr><th>Board<th>App<th>Difference<tr>${cell(r, 'board')}${cell(r, 'app')}${cell(r, 'diff')}</table>`}`).join('')}</html>`);
}
await browser.close();
server.close();
if (failed) process.exitCode = 1;
