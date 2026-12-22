/**
 * Pure helpers for the quiz player's answer inputs (no React, no DOM), kept
 * here so they are unit-tested. The server validates and grades every answer;
 * these only shape what the screen sends.
 */

/** Parse a typed number: commas as thousands separators, an optional leading ₹ or trailing %. */
export function parseNumberInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/[₹,\s%]/g, '').replace(/^−/, '-');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** Move one item in an ordering answer up (-1) or down (+1). */
export function moveItem<T>(list: T[], index: number, delta: -1 | 1): T[] {
  const j = index + delta;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[index], next[j]] = [next[j], next[index]];
  return next;
}
