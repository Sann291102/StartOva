import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { LESSON_NAMES } from '@/lib/reference/lessons';
import { LESSON_ART } from './LessonArt';
import { Picture } from './Parts';

const draw = (lesson?: string) => renderToStaticMarkup(<Picture name="Any name" lesson={lesson} />);

it('gives every lesson a drawing of its own, and no drawing to a lesson that is gone', () => {
  expect(Object.keys(LESSON_ART).sort()).toEqual(LESSON_NAMES.map((l) => l.id).sort());
  expect(new Set(LESSON_NAMES.map((l) => draw(l.id))).size).toBe(LESSON_NAMES.length);
});

it('draws candles from the name where there is no drawing', () => {
  expect(draw('a-new-lesson')).toBe(draw());
  expect(draw('order-blocks')).not.toBe(draw());
});

it('takes every colour from the theme, and no number is broken', () => {
  for (const { id } of LESSON_NAMES) {
    const svg = draw(id);
    expect(svg, id).toContain('viewBox="0 0 220 84"');
    expect(svg, id).toContain('aria-hidden="true"');
    expect(svg, id).not.toMatch(/NaN|undefined|Infinity/);
    for (const [, paint] of Array.from(svg.matchAll(/(?:fill|stroke)="([^"]*)"/g))) expect(paint, id).toMatch(/^(none|var\(--[\w-]+\))$/);
  }
});
