// Geometric monoline "StartOva" wordmark, drawn as stroked paths (no font).
// Units: baseline y=40, cap height 34 (top y=6), x-height 22 (top y=18).
export const STROKE = 4.4;
const sw = STROKE;

// Each glyph: { w: advance width, d: path at origin x=0, part: 'start'|'ova' }
const G = {
  S: { w: 25, d: 'M20.6 11.6C19 8.4 15.9 6.4 12.1 6.4C7.3 6.4 3.9 9.2 3.9 13.4C3.9 17.8 7.6 19.5 12.6 21C18.3 22.7 21.9 24.9 21.9 30.6C21.9 35.6 17.9 39.6 12.3 39.6C7.6 39.6 4.2 37.3 2.6 33.6' },
  t: { w: 15, d: 'M5.8 9.2V33.4C5.8 36.9 7.4 38.2 10.4 38.2H12.6M1 19.2H12.4' },
  a: { w: 26, d: 'M20.9 18.2V40M20.9 29.1A9.3 9.3 0 1 1 2.3 29.1A9.3 9.3 0 1 1 20.9 29.1Z' },
  r: { w: 16, d: 'M3.6 18.2V40M3.6 28.6C3.6 22 7.4 18.4 13.6 18.4' },
  O: { w: 37, d: 'M18.6 6.4A16.4 16.8 0 1 1 18.59 6.4Z' },
  v: { w: 22, d: 'M1.4 18.2L10.6 39.4L19.8 18.2' },
};
const ORDER = [['S', 'start'], ['t', 'start'], ['a', 'start'], ['r', 'start'], ['t', 'start'], ['O', 'ova'], ['v', 'ova'], ['a', 'ova']];
// kerning adjustments before each glyph
const KERN = [0, -1, 0, 0, -1.4, 2.2, 0.6, 0];

export function layout(x0 = 0) {
  let x = x0;
  const parts = { start: [], ova: [] };
  ORDER.forEach(([g, part], i) => {
    x += KERN[i];
    parts[part].push({ d: G[g].d, x });
    x += G[g].w;
  });
  return { parts, width: x - x0 };
}

export function wordmarkSvg({ x = 0, y = 0, scale = 1, ink, ovaFill }) {
  const { parts } = layout(0);
  const grp = (arr, stroke) => arr.map((p) => `<path transform="translate(${p.x} 0)" d="${p.d}"/>`).join('');
  return `<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke-width="${sw}" stroke-linecap="butt" stroke-linejoin="round">` +
    `<g stroke="${ink}">${grp(parts.start)}</g><g stroke="${ovaFill}">${grp(parts.ova)}</g></g>`;
}
