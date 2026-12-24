import { describe, expect, it } from 'vitest';
import type { ChartDrawing, DrawingViewport } from '../drawings';
import { BEAT, buildTimeline, COMPLETE, MAX_MS, MAX_VISITS, penAt, progressAt, starAt, stepAt } from './timeline';

/** One pixel per second and per rupee, upside down like a screen: easy to check by hand. */
const view: DrawingViewport = { timeToX: (t) => t, priceToY: (p) => 400 - p, paneWidth: 800, paneHeight: 400 };
const base = { tag: 'study', direction: 'bullish' } as const;
const line: ChartDrawing = { ...base, id: 'line', kind: 'line', from: { time: 100, price: 100 }, to: { time: 300, price: 200 }, extendRight: true };
const level: ChartDrawing = { ...base, id: 'level', kind: 'level', price: 150, fromTime: 200 };
const zone: ChartDrawing = { ...base, id: 'zone', kind: 'zone', top: 300, bottom: 250, startTime: 400, endTime: 500 };
const ring: ChartDrawing = { ...base, id: 'ring', kind: 'ring', fromTime: 600, toTime: 620, top: 220, bottom: 180 };
const dots: ChartDrawing = { ...base, id: 'dots', kind: 'dots', points: [{ time: 50, price: 50 }, { time: 150, price: 60 }] };
const note: ChartDrawing = { ...base, id: 'note', kind: 'note', time: 700, price: 90, side: 'below' };
const all = [line, level, zone, ring, dots, note];

describe('the order of drawing', () => {
  const timeline = buildTimeline(all, view);

  it('takes the shapes one after the other, in the order they are given', () => {
    expect(timeline.beats.map((b) => b.id)).toEqual(['line', 'level', 'zone', 'ring', 'dots', 'note']);
    timeline.beats.forEach((b, i) => {
      expect(b.goAt).toBeLessThan(b.drawAt);
      expect(b.drawAt).toBeLessThan(b.doneAt);
      if (i) expect(b.goAt).toBeGreaterThan(timeline.beats[i - 1]!.doneAt);
    });
  });

  it('ends with everything complete, exactly as the still drawing', () => {
    for (const d of all) expect(progressAt(timeline, d.id, timeline.done)).toEqual(COMPLETE);
  });

  it('covers a shape until its turn, and names it only when it is finished', () => {
    const [first, second] = timeline.beats;
    expect(progressAt(timeline, 'level', first!.doneAt).shape).toBe(0);
    expect(progressAt(timeline, 'level', second!.doneAt - 1).label).toBe(0);
    expect(progressAt(timeline, 'level', second!.doneAt + BEAT.label).label).toBe(1);
  });

  it('never goes back', () => {
    for (const d of all) {
      let was = 0;
      for (let t = 0; t <= timeline.end; t += 16) {
        const { shape } = progressAt(timeline, d.id, t);
        expect(shape).toBeGreaterThanOrEqual(was);
        was = shape;
      }
    }
  });

  it('counts the steps for her panel', () => {
    expect(stepAt(timeline, 0)).toEqual({ step: 1, of: 6 });
    expect(stepAt(timeline, timeline.done)).toEqual({ step: 6, of: 6 });
  });
});

describe('the star', () => {
  const timeline = buildTimeline(all, view);

  it('is on the first point of a shape when it begins, and on the last when it is done', () => {
    for (const b of timeline.beats) {
      const d = all.find((x) => x.id === b.id)!;
      for (const [t, p] of [[b.drawAt, 0], [b.doneAt, 1]] as const) {
        const star = starAt(timeline, all, t, view)!, pen = penAt(d, p, view)!;
        expect(star.x).toBeCloseTo(pen.x, 5);
        expect(star.y).toBeCloseTo(pen.y, 5);
      }
    }
  });

  it('comes, stays in sight and is gone at the end', () => {
    expect(starAt(timeline, all, 0, view)!.alpha).toBe(0);
    expect(starAt(timeline, all, BEAT.arrive, view)!.alpha).toBe(1);
    expect(starAt(timeline, all, timeline.end, view)).toBeNull();
    for (let t = 0; t < timeline.done; t += 16) {
      const star = starAt(timeline, all, t, view)!;
      expect(star.x).toBeGreaterThanOrEqual(0);
      expect(star.x).toBeLessThanOrEqual(800);
    }
  });

  it('moves without a jump', () => {
    let was = starAt(timeline, all, 0, view)!;
    for (let t = 8; t < timeline.end; t += 8) {
      const now = starAt(timeline, all, t, view);
      if (!now) break;
      expect(Math.hypot(now.x - was.x, now.y - was.y)).toBeLessThan(40);
      was = now;
    }
  });
});

describe('what is not worth a journey', () => {
  it('a shape outside the view appears by itself, and is complete at the end', () => {
    const far: ChartDrawing = { ...line, id: 'far', from: { time: -500, price: 10 }, to: { time: -300, price: 20 }, extendRight: false };
    const timeline = buildTimeline([far, level], view);
    expect(timeline.beats.map((b) => b.id)).toEqual(['level']);
    expect(progressAt(timeline, 'far', timeline.done)).toEqual(COMPLETE);
  });

  it('nothing in sight: no star, and it is over quickly', () => {
    const timeline = buildTimeline([{ ...level, price: 5000 }], view);
    expect(starAt(timeline, [], 100, view)).toBeNull();
    expect(timeline.end).toBeLessThan(1000);
  });

  it('a long list ends within the longest time, and she visits only the first ones', () => {
    const many = Array.from({ length: 60 }, (_, i): ChartDrawing => ({ ...level, id: `l${i}`, price: i * 6 }));
    const timeline = buildTimeline(many, view);
    expect(timeline.beats).toHaveLength(MAX_VISITS);
    expect(timeline.done).toBeLessThanOrEqual(MAX_MS + 1);
    expect(progressAt(timeline, 'l59', timeline.done)).toEqual(COMPLETE);
  });
});
