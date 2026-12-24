import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LESSON_NAMES } from '@/lib/reference/lessons';
import { daysInARow, pictureOf, readReading, topicOf, weekOf, withPart } from './home';

const at = (iso: string) => Date.parse(`${iso}:00+05:30`);

describe('the week of a learner', () => {
  it('runs from Monday to Sunday in India, whatever the clock of the browser says', () => {
    // Thursday 24 December, half past midnight in India, still Wednesday in London.
    const week = weekOf(['2026-12-21', '2026-12-23'], at('2026-12-24T00:30'));
    expect(week.map((d) => [d.name, d.state])).toEqual([['Mon', 'done'], ['Tue', 'none'], ['Wed', 'done'], ['Thu', 'next'], ['Fri', 'none'], ['Sat', 'none'], ['Sun', 'none']]);
    expect(week[0]!.date).toBe('2026-12-21');
    expect(weekOf(['2026-12-24'], at('2026-12-24T10:00')).map((d) => d.state).join()).toBe('none,none,none,done,next,none,none');
  });

  it('counts days in a row; a day that is not over yet does not end them', () => {
    const days = ['2026-12-21', '2026-12-22', '2026-12-23'];
    expect(daysInARow(days, at('2026-12-24T09:00'))).toBe(3);
    expect(daysInARow([...days, '2026-12-24'], at('2026-12-24T09:00'))).toBe(4);
    expect(daysInARow(days, at('2026-12-25T09:00'))).toBe(0);
    expect(daysInARow([], at('2026-12-25T09:00'))).toBe(0);
  });
});

describe('where somebody stopped reading', () => {
  it('belongs to one person and survives anything that is stored', () => {
    const r = withPart(readReading(null, 'a'), 'trend', 2, 5);
    expect(readReading(JSON.stringify(r), 'a')).toEqual({ person: 'a', last: 'trend', parts: { trend: { at: 2, of: 5 } } });
    expect(readReading(JSON.stringify(r), 'b').last).toBeNull();
    expect(readReading('{', 'a').parts).toEqual({});
    expect(readReading(JSON.stringify({ person: 'a', last: 'x', parts: { x: { at: 9, of: 5 } } }), 'a')).toEqual({ person: 'a', last: null, parts: {} });
  });
});

it('gives every topic a name of the design and every name its own picture', () => {
  expect([topicOf('order-blocks'), topicOf('trend'), topicOf('something new')]).toEqual(['Smart money', 'Structure', 'Other']);
  expect(pictureOf('a')).toEqual(pictureOf('a'));
  expect(pictureOf('a')).not.toEqual(pictureOf('b'));
  for (const c of pictureOf('trend')) expect(c.h >= Math.max(c.o, c.c) && c.l <= Math.min(c.o, c.c)).toBe(true);
});

it('the search knows every lesson of the server by its name', () => {
  const text = ['lessons-beginner', 'lessons-advanced'].map((f) => readFileSync(fileURLToPath(new URL(`../../../../../services/api/src/learning/curriculum/${f}.ts`, import.meta.url)), 'utf8')).join('');
  const server = Array.from(text.matchAll(/^ {4}id: '([\w-]+)',\s+(?:track: '\w+',\s+)?(?:topic: '[\w-]+',\s+)?title: '([^']+)'/gm), (m) => ({ id: m[1], title: m[2] }));
  expect(server.length).toBeGreaterThan(10);
  expect([...LESSON_NAMES]).toEqual(server);
});
