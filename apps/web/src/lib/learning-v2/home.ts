import type { PathLesson, PathsResponse } from './types';

/** The small arithmetic of the Learning pages. Pure, so it is tested without a screen. */

export const TOPICS = ['Candles', 'Structure', 'Risk', 'Options', 'Indicators', 'Smart money'] as const;
export type TopicName = (typeof TOPICS)[number] | 'Other';
const TOPIC: Record<string, TopicName> = {
  candlesticks: 'Candles', 'support-resistance': 'Structure', trend: 'Structure', 'market-structure': 'Structure', 'risk-management': 'Risk', options: 'Options', indicators: 'Indicators',
  liquidity: 'Smart money', 'smart-money-concepts': 'Smart money', 'order-blocks': 'Smart money', 'fair-value-gaps': 'Smart money',
};
export const topicOf = (topic: string): TopicName => TOPIC[topic] ?? 'Other';

export const allLessons = (p: PathsResponse): PathLesson[] => p.tracks.flatMap((t) => t.lessons);

/** How far a person read, per lesson: kept in this browser, because the server knows only finished lessons. */
export type Reading = { person: string; last: string | null; parts: Record<string, { at: number; of: number }> };
export function readReading(raw: string | null, person: string): Reading {
  const empty: Reading = { person, last: null, parts: {} };
  try {
    const r = JSON.parse(raw ?? 'null') as Reading | null;
    if (!r || r.person !== person || typeof r.parts !== 'object' || r.parts === null) return empty;
    const parts = Object.fromEntries(Object.entries(r.parts).filter(([, p]) => Number.isInteger(p?.at) && Number.isInteger(p?.of) && p.at >= 0 && p.at < p.of));
    return { person, last: typeof r.last === 'string' && parts[r.last] ? r.last : null, parts };
  } catch {
    return empty;
  }
}
export const withPart = (r: Reading, lesson: string, at: number, of: number): Reading => ({ ...r, last: lesson, parts: { ...r.parts, [lesson]: { at, of } } });

const DAY = 86_400_000;
const istDay = (t: number) => new Date(t + 330 * 60_000).toISOString().slice(0, 10);
const NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Monday to Sunday of this week. Today is "Next" until something is done; days behind without anything stay empty. */
export function weekOf(activeDays: readonly string[], now: number): Array<{ name: string; date: string; state: 'done' | 'next' | 'none' }> {
  const today = istDay(now);
  const back = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const monday = Date.parse(`${today}T00:00:00Z`) - back * DAY;
  const done = new Set(activeDays);
  const next = done.has(today) ? new Date(Date.parse(`${today}T00:00:00Z`) + DAY).toISOString().slice(0, 10) : today;
  return NAMES.map((name, i) => {
    const date = new Date(monday + i * DAY).toISOString().slice(0, 10);
    return { name, date, state: done.has(date) ? 'done' : date === next ? 'next' : 'none' };
  });
}

/** Days in a row up to today; a day that is not over yet does not end them. */
export function daysInARow(activeDays: readonly string[], now: number): number {
  const done = new Set(activeDays);
  let at = Date.parse(`${istDay(now)}T00:00:00Z`);
  if (!done.has(istDay(now))) at -= DAY;
  let n = 0;
  while (done.has(new Date(at).toISOString().slice(0, 10))) { n += 1; at -= DAY; }
  return n;
}

/** Candles of a small picture: always the same for the same name, and no market data. */
export function pictureOf(name: string, n = 12): Array<{ o: number; c: number; h: number; l: number }> {
  let seed = 7;
  for (let i = 0; i < name.length; i += 1) seed = (seed * 31 + name.charCodeAt(i)) % 2147483647;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let at = 0;
  const list = Array.from({ length: n }, () => {
    const o = at;
    const c = o + (next() - 0.44) * 20;
    at = c;
    return { o, c, h: Math.max(o, c) + 4 + next() * 5, l: Math.min(o, c) - 4 - next() * 5 };
  });
  return list;
}
