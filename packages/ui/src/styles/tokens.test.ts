// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const block = (start: string) => css.slice(css.indexOf(start), css.indexOf('}', css.indexOf(start)));
const read = (text: string) => Object.fromEntries([...text.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
const light = read(block(':root {'));
const themes = { light, dark: { ...light, ...read(block(":root[data-theme='dark']")) }, 'high contrast': { ...light, ...read(block(":root[data-theme='high-contrast']")) } };

function colour(theme: Record<string, string>, name: string): number[] {
  const value = theme[name] ?? '';
  const other = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (other) return colour(theme, other);
  const hex = value.match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1];
  if (!hex) throw new Error(`${name} is not a plain colour: ${value}`);
  return (hex.length === 3 ? [...hex].map((c) => c + c) : hex.match(/../g)!).map((c) => parseInt(c, 16) / 255);
}
const light1 = (c: number[]) => c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const contrast = (a: number[], b: number[]) => {
  const [x, y] = [light1(a), light1(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

describe.each(Object.entries(themes))('%s', (_, theme) => {
  it.each([
    ...['--text', '--muted', '--faint', '--accent', '--up-text', '--down-text', '--amber'].flatMap((t) => [[t, '--bg'], [t, '--card']]),
    ['--text', '--hover'], ['--muted', '--hover'], ['--accent', '--accent-bg'], ['--amber', '--amber-bg'], ['--on-fill', '--fill'],
    ...[0, 1, 2, 3, 4, 5, 6, 'none'].map((n) => ['--on-fill', `--map-${n}`]),
  ])('%s on %s can be read (4.5 to 1)', (text, ground) => {
    expect(contrast(colour(theme, text!), colour(theme, ground!))).toBeGreaterThanOrEqual(4.5);
  });
});

it('holds the values of the approved boards', () => {
  const board = {
    light: { '--bg': '#f5f7fb', '--card': '#ffffff', '--border': '#e0e5ef', '--border2': '#c3cddf', '--text': '#1c2536', '--muted': '#566584', '--accent': '#6d28d9', '--accent-bg': '#efe8fd', '--green': '#089981', '--red': '#e4573d', '--up-text': '#067a67', '--down-text': '#c23a22', '--amber': '#8a5600', '--amber-bg': '#fdf3e3', '--hover': '#edf1f8', '--flat': '#c9d2e0', '--fill': '#7c3aed' },
    dark: { '--bg': '#0d1524', '--card': '#131e33', '--border': '#1e2c47', '--border2': '#3a4d78', '--text': '#e2e8f0', '--muted': '#8ea0c4', '--accent': '#a78bfa', '--accent-bg': '#2a2350', '--green': '#26a69a', '--red': '#ef5350', '--up-text': '#3dbfb2', '--down-text': '#ff7d79', '--amber': '#f0a53c', '--amber-bg': '#3a2d14', '--hover': '#182642', '--flat': '#4a5a7d', '--fill': '#7c3aed' },
    'high contrast': { '--bg': '#000000', '--card': '#0a0a0a', '--border': '#8a8a8a', '--border2': '#ffffff', '--text': '#ffffff', '--muted': '#d6d6d6', '--accent': '#c4b5fd', '--accent-bg': '#1a1430', '--green': '#00e676', '--red': '#ff5252', '--up-text': '#00e676', '--down-text': '#ff7a7a', '--amber': '#ffca28', '--amber-bg': '#332400', '--hover': '#1a1a1a', '--flat': '#aaaaaa', '--fill': '#7c3aed' },
  };
  for (const [name, want] of Object.entries(board)) expect(themes[name as keyof typeof themes], name).toMatchObject(want);
});
