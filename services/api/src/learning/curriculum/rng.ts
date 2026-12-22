import { randomInt } from 'node:crypto';
import type { Rng } from './types';

/**
 * A seeded generator (mulberry32). Each question gets a seed from the OS
 * random source, stored with the attempt, so every attempt is different and
 * any question can be rebuilt exactly for review.
 */
export function seededRng(seed: number): Rng {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng: Rng = {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (items) => items[Math.floor(next() * items.length)],
    shuffle: (items) => {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
    real: (min, max, dp = 2) => round(min + next() * (max - min), dp),
  };
  return rng;
}

export function freshSeed(): number {
  return randomInt(1, 2 ** 31 - 1);
}

export function round(n: number, dp = 2): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

/** Indian-style grouping for rupee amounts in question text. */
export function inr(n: number, dp = 0): string {
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
}

export function num(n: number, dp = 2): string {
  return n.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
