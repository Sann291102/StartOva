// Generates the StartOva S-star mark geometry on a 64x64 grid.
// Centerline: a ribbon S that starts inside a sheared four-point "Twist" star
// (bottom-left), tapers out of the star's right arm, sweeps through the S and
// leaves the top terminal as an up-right arrow.
import { writeFileSync } from 'node:fs';

const f = (n) => Math.round(n * 100) / 100;

// Centerline control points (uniform Catmull-Rom through them).
const C = [
  [12.5, 50.5], [20, 53.6], [31, 54.4], [41, 51.4], [46.4, 44.6], [44.6, 37.6],
  [37.5, 33.4], [27.5, 30.6], [19.6, 26.4], [16.8, 19.6], [20.6, 13.4], [28.6, 10.4],
  [38.4, 9.6], [45.8, 7.6], [50.6, 5.6],
];

function catmull(pts, samplesPerSeg) {
  const out = [];
  const P = [pts[0], ...pts, pts[pts.length - 1]];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    for (let s = 0; s < samplesPerSeg; s++) {
      const t = s / samplesPerSeg, t2 = t * t, t3 = t2 * t;
      const c = (a, b, cc, d) => 0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
      out.push([c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

const line = catmull(C, 10);
// arc length param
const L = [0];
for (let i = 1; i < line.length; i++) L.push(L[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
const total = L[L.length - 1];

const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const W = Number(process.env.MARK_W || 8.6);
function width(u) {
  // u in [0,1] along the ribbon
  const taperIn = 0.6 + (W - 0.6) * smooth(0.0, 0.3, u); // thin inside the star, full by 30%
  const shaft = 1 - 0.28 * smooth(0.86, 1.0, u); // slightly thinner arrow shaft
  return taperIn * shaft;
}

const left = [], right = [];
for (let i = 0; i < line.length; i++) {
  const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
  let tx = b[0] - a[0], ty = b[1] - a[1];
  const n = Math.hypot(tx, ty) || 1; tx /= n; ty /= n;
  const nx = -ty, ny = tx;
  const w = width(L[i] / total) / 2;
  left.push([line[i][0] + nx * w, line[i][1] + ny * w]);
  right.push([line[i][0] - nx * w, line[i][1] - ny * w]);
}

// Polyline -> smooth cubic path (Catmull-Rom to Bezier), every 2nd point.
function toCubic(pts, closed = false) {
  const p = pts;
  let d = `M${f(p[0][0])} ${f(p[0][1])}`;
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[Math.max(0, i - 1)], p1 = p[i], p2 = p[i + 1], p3 = p[Math.min(p.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}
const thin = (arr) => arr.filter((_, i) => i % 2 === 0 || i === arr.length - 1);
const lt = thin(left), rt = thin(right).reverse();
const ribbon = toCubic(lt).replace(/$/, '') + 'L' + toCubic(rt).slice(1) + 'Z';

// Arrowhead at the top terminal, aligned with the final tangent.
const e = line[line.length - 1], pe = line[line.length - 4];
let dx = e[0] - pe[0], dy = e[1] - pe[1];
const dn = Math.hypot(dx, dy); dx /= dn; dy /= dn;
const px = -dy, py = dx;
const tip = [e[0] + dx * 7.0, e[1] + dy * 7.0];
const back = [e[0] - dx * 2.6, e[1] - dy * 2.6];
const hw = 6.0;
const notch = [e[0] + dx * 0.8, e[1] + dy * 0.8];
const arrow = `M${f(tip[0])} ${f(tip[1])}L${f(back[0] + px * hw)} ${f(back[1] + py * hw)}L${f(back[0] - px * hw)} ${f(back[1] - py * hw)}Z`;

// Twist star (concept 10 geometry, 48-grid, centre 24,24), placed at the ribbon start.
const TW = [[28, 4], [28.6, 19.4], [42, 24], [28.6, 28.6], [20, 44], [19.4, 28.6], [6, 24], [19.4, 19.4]];
const s = Number(process.env.STAR_S || 0.56), cx = C[0][0], cy = C[0][1];
const star = 'M' + TW.map(([x, y]) => `${f(cx + (x - 24) * s)} ${f(cy + (y - 24) * s)}`).join('L') + 'Z';

const geo = { ribbon, arrow, star, box: 64 };
writeFileSync(new URL(process.env.OUT || './geometry.json', import.meta.url), JSON.stringify(geo, null, 2));
console.log('ribbon chars', ribbon.length, 'star', star, 'arrow', arrow);
