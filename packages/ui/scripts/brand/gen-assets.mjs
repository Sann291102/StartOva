// Regenerate: node gen.mjs && MARK_W=11 STAR_S=0.62 OUT=./geometry-bold.json node gen.mjs && node gen-assets.mjs <repoRoot>
// Writes every StartOva brand asset into the repo from one geometry source.
// usage: node gen-assets.mjs <repoRoot>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { STROKE, layout } from './wordmark.mjs';

const ROOT = process.argv[2];
const require = createRequire(join(ROOT, 'package.json'));
const sharp = require('sharp');
const here = (f) => new URL(f, import.meta.url);
const G = JSON.parse(readFileSync(here('./geometry.json'), 'utf8'));
const GB = JSON.parse(readFileSync(here('./geometry-bold.json'), 'utf8'));

const PAL = {
  light: { a: '#7C3AED', b: '#0284C7', ink: '#0B0F1A' }, // on light grounds
  dark: { a: '#8B5CF6', b: '#22B4FF', ink: '#F8FAFC' }, // on dark grounds
};
const NAVY = '#0B0F1A';

// ---- bake glyph x-offsets into absolute path data ----------------------------
function shiftPath(d, dx) {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g);
  let out = '', cmd = '', args = [];
  const flush = () => {
    if (!cmd) return;
    const per = { M: 2, L: 2, C: 6, H: 1, V: 1, A: 7, Z: 0 }[cmd];
    if (per === 0) { out += 'Z'; return; }
    for (let i = 0; i < args.length; i += per) {
      const g = args.slice(i, i + per);
      if (cmd === 'H') g[0] += dx;
      else if (cmd === 'A') g[5] += dx;
      else if (cmd !== 'V') for (let j = 0; j < g.length; j += 2) g[j] += dx;
      out += (i === 0 ? cmd : cmd === 'M' ? 'L' : cmd) + g.map((n) => Math.round(n * 100) / 100).join(' ');
    }
  };
  for (const t of tokens) {
    if (/[A-Za-z]/.test(t)) { flush(); cmd = t.toUpperCase(); args = []; if (cmd === 'Z') { flush(); cmd = ''; } }
    else args.push(parseFloat(t));
  }
  flush();
  return out;
}
const L = layout(0);
const WM = {
  start: L.parts.start.map((p) => shiftPath(p.d, p.x)).join(''),
  ova: L.parts.ova.map((p) => shiftPath(p.d, p.x)).join(''),
  width: L.width,
  stroke: STROKE,
  ovaX0: L.parts.ova[0].x,
};

// ---- svg fragments -------------------------------------------------------------
const grad = (id, p, x1, y1, x2, y2) =>
  `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${p.a}"/><stop offset="1" stop-color="${p.b}"/></linearGradient>`;

function markFrag(tone, { geo = G, id = 'som' } = {}) {
  if (tone === 'white' || tone === 'black') {
    const c = tone === 'white' ? '#FFFFFF' : NAVY;
    return { defs: '', body: `<g fill="${c}"><path d="${geo.ribbon}"/><path d="${geo.arrow}"/><path d="${geo.star}"/></g>` };
  }
  const p = PAL[tone];
  return {
    defs: grad(id, p, 10, 56, 56, 6),
    body: `<path fill="url(#${id})" d="${geo.ribbon}"/><path fill="url(#${id})" d="${geo.arrow}"/><path fill="${p.a}" d="${geo.star}"/>`,
  };
}
function wordFrag(tone, id = 'sow') {
  let ink, ova, defs = '';
  if (tone === 'white') { ink = ova = '#FFFFFF'; }
  else if (tone === 'black') { ink = ova = NAVY; }
  else { const p = PAL[tone]; ink = p.ink; ova = `url(#${id})`; defs = grad(id, p, WM.ovaX0, 0, WM.width, 0); }
  return {
    defs,
    body: `<g fill="none" stroke-width="${WM.stroke}" stroke-linecap="butt" stroke-linejoin="round"><path stroke="${ink}" d="${WM.start}"/><path stroke="${ova}" d="${WM.ova}"/></g>`,
  };
}
const svgDoc = (vb, w, h, inner, title) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${w}" height="${h}" role="img" aria-label="${title}"><title>${title}</title>${inner}</svg>\n`;

// horizontal: mark 46 tall centred on the cap height, wordmark after a gap
function horizontal(tone) {
  const m = markFrag(tone), w = wordFrag(tone);
  const ms = 46 / 64, gap = 11, wx = 46 + gap;
  const W = wx + WM.width + 2;
  const inner = `<defs>${m.defs}${w.defs}</defs><g transform="scale(${ms})">${m.body}</g><g transform="translate(${wx} 0)">${w.body}</g>`;
  return { svg: svgDoc(`-1 -1 ${W + 2} 48`, Math.round((W + 2) * 2), 96, inner, 'StartOva'), w: W + 2, h: 48 };
}
function stacked(tone) {
  const m = markFrag(tone), w = wordFrag(tone);
  const W = WM.width + 4, mx = (W - 64) / 2, wy = 72;
  const inner = `<defs>${m.defs}${w.defs}</defs><g transform="translate(${mx} 0)">${m.body}</g><g transform="translate(2 ${wy})">${w.body}</g>`;
  return svgDoc(`0 -2 ${W} ${wy + 46}`, Math.round(W * 2), Math.round((wy + 46) * 2), inner, 'StartOva');
}
function symbol(tone) {
  const m = markFrag(tone);
  return svgDoc('0 0 64 64', 64, 64, `<defs>${m.defs}</defs>${m.body}`, 'StartOva');
}
// app icon: deep-navy rounded tile, bold geometry, on-dark palette
function appIcon(radius = 14) {
  const m = markFrag('dark', { geo: GB, id: 'soi' });
  const s = 0.8, off = (64 - 64 * s) / 2;
  return svgDoc('0 0 64 64', 64, 64, `<defs>${m.defs}</defs><rect width="64" height="64" rx="${radius}" fill="${NAVY}"/><g transform="translate(${off} ${off}) scale(${s})">${m.body}</g>`, 'StartOva');
}

// ---- write files ---------------------------------------------------------------
const BRAND = join(ROOT, 'packages/ui/brand');
mkdirSync(BRAND, { recursive: true });
const files = {
  'startova-logo-horizontal.svg': horizontal('light').svg,
  'startova-logo-horizontal-on-dark.svg': horizontal('dark').svg,
  'startova-logo-horizontal-white.svg': horizontal('white').svg,
  'startova-logo-horizontal-dark.svg': horizontal('black').svg,
  'startova-logo-stacked.svg': stacked('light'),
  'startova-logo-stacked-on-dark.svg': stacked('dark'),
  'startova-logo-stacked-white.svg': stacked('white'),
  'startova-logo-stacked-dark.svg': stacked('black'),
  'startova-symbol.svg': symbol('light'),
  'startova-symbol-on-dark.svg': symbol('dark'),
  'startova-symbol-white.svg': symbol('white'),
  'startova-symbol-dark.svg': symbol('black'),
  'startova-app-icon.svg': appIcon(),
};
for (const [n, s] of Object.entries(files)) writeFileSync(join(BRAND, n), s);

const png = (svg, size, out) => sharp(Buffer.from(svg), { density: 72 * Math.max(1, size / 64) }).resize(size, size).png().toFile(out);
const icon = appIcon();
const iconSquare = appIcon(0); // apple-touch icons are masked by the OS: no own radius
await png(icon, 512, join(BRAND, 'startova-app-icon-512.png'));
await png(icon, 192, join(BRAND, 'startova-app-icon-192.png'));
await png(icon, 32, join(BRAND, 'startova-favicon-32.png'));
await png(icon, 16, join(BRAND, 'startova-favicon-16.png'));

// social / profile avatar: 400x400 navy, symbol centred
{
  const m = markFrag('dark', { geo: GB, id: 'soa' });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 64 64"><defs>${m.defs}</defs><rect width="64" height="64" fill="${NAVY}"/><g transform="translate(11.2 11.2) scale(0.65)">${m.body}</g></svg>`;
  await sharp(Buffer.from(svg), { density: 600 }).resize(400, 400).png().toFile(join(BRAND, 'startova-social-avatar-400.png'));
}
// open-graph / social banner: 1200x630, horizontal lockup on navy
async function ogImage(out) {
  const h = horizontal('dark');
  const scale = 860 / h.w, x = (1200 - h.w * scale) / 2, y = (630 - h.h * scale) / 2;
  const inner = h.svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<title>.*?<\/title>/, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="${NAVY}"/><g transform="translate(${x} ${y}) scale(${scale}) translate(1 1)">${inner}</g></svg>`;
  await sharp(Buffer.from(svg), { density: 144 }).resize(1200, 630).png().toFile(out);
}
await ogImage(join(BRAND, 'startova-social-banner-1200x630.png'));

// Next.js file-based metadata icons (web + admin)
for (const app of ['apps/web/src/app', 'apps/admin/src/app']) {
  writeFileSync(join(ROOT, app, 'icon.svg'), icon);
  await png(iconSquare, 180, join(ROOT, app, 'apple-icon.png'));
}
mkdirSync(join(ROOT, 'apps/web/public/brand'), { recursive: true });
await ogImage(join(ROOT, 'apps/web/public/brand/startova-social-banner-1200x630.png'));

// TypeScript geometry for the React logo component
const ts = `/**
 * StartOva brand geometry — GENERATED, do not edit by hand.
 *
 * One source for every rendering of the mark: the React logo component in
 * ./StartOvaLogo.tsx and the static files in packages/ui/brand/. The mark is a
 * ribbon S on a 64-unit grid that tapers out of a sheared four-point "Twist"
 * star (lower terminal) and leaves its upper terminal as an up-right arrow.
 * The wordmark is drawn as stroked paths so it needs no font.
 */
export const MARK = {
  viewBox: 64,
  ribbon: ${JSON.stringify(G.ribbon)},
  arrow: ${JSON.stringify(G.arrow)},
  star: ${JSON.stringify(G.star)},
} as const;

/** Heavier cut for small tiles (favicon, app icon). */
export const MARK_BOLD = {
  viewBox: 64,
  ribbon: ${JSON.stringify(GB.ribbon)},
  arrow: ${JSON.stringify(GB.arrow)},
  star: ${JSON.stringify(GB.star)},
} as const;

/** Wordmark on a baseline at y=40, cap height 34; "Start" and "Ova" are separate strokes. */
export const WORDMARK = {
  start: ${JSON.stringify(WM.start)},
  ova: ${JSON.stringify(WM.ova)},
  width: ${Math.round(WM.width * 100) / 100},
  ovaX0: ${Math.round(WM.ovaX0 * 100) / 100},
  stroke: ${WM.stroke},
} as const;

/** Brand palette. Purple is the mark's accent only; blue stays the product's action colour. */
export const BRAND_COLORS = {
  novaPurple: '#7C3AED',
  techBlue: '#0EA5FF',
  deepNavy: '#0B0F1A',
  softWhite: '#F8FAFC',
  onLight: { from: '${PAL.light.a}', to: '${PAL.light.b}' },
  onDark: { from: '${PAL.dark.a}', to: '${PAL.dark.b}' },
} as const;
`;
mkdirSync(join(ROOT, 'packages/ui/src/brand'), { recursive: true });
writeFileSync(join(ROOT, 'packages/ui/src/brand/geometry.ts'), ts);
console.log('done; wordmark width', WM.width);
