import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '../curriculum';
import { seededRng } from '../curriculum/rng';
import { flagsFor, gateCheck, QUALITY_THRESHOLDS, sampleView, templateQuality, type AnswerGroup, type GateCheck } from './question-quality';

/**
 * Learning v2 question quality (Task 4D, admin view). The rules under test:
 *   - accuracy is judged only with enough answers, and the flags follow the
 *     stated thresholds;
 *   - answers aggregate per template and difficulty, and answers for a
 *     template that no longer exists are counted, not dropped;
 *   - the generator sample runs the same quality gate learners' questions
 *     pass, and every template in the curriculum passes it today;
 *   - the sample question shows exactly one correct option.
 * Answer groups below are TEST DATA.
 */

const cleanGate: GateCheck = { requested: 36, rejectedTries: 0, failed: 0, problems: [] };
const seeds = (seed: number) => {
  const rng = seededRng(seed);
  return () => rng.int(1, 2 ** 31 - 2);
};

describe('flagsFor', () => {
  it('does not judge accuracy below the minimum number of answers', () => {
    expect(flagsFor(0, null, cleanGate)).toEqual(['unused']);
    expect(flagsFor(QUALITY_THRESHOLDS.minAnswers - 1, 1, cleanGate)).toEqual(['low-data']);
  });

  it('flags too easy, too hard, and ok by the thresholds', () => {
    const n = QUALITY_THRESHOLDS.minAnswers;
    expect(flagsFor(n, QUALITY_THRESHOLDS.tooEasy, cleanGate)).toEqual(['too-easy']);
    expect(flagsFor(n, QUALITY_THRESHOLDS.tooHard, cleanGate)).toEqual(['too-hard']);
    expect(flagsFor(n, 0.7, cleanGate)).toEqual(['ok']);
  });

  it('flags gate rejections above the share, and any request that never passed', () => {
    expect(flagsFor(40, 0.7, { requested: 36, rejectedTries: 10, failed: 0, problems: [] })).toEqual(['gate-rejections']);
    expect(flagsFor(40, 0.7, { requested: 36, rejectedTries: 1, failed: 0, problems: [] })).toEqual(['ok']);
    expect(flagsFor(0, null, { requested: 36, rejectedTries: 3, failed: 1, problems: ['x'] })).toEqual(['unused', 'gate-rejections']);
  });
});

describe('templateQuality', () => {
  const t = TEMPLATES[0];
  const groups: AnswerGroup[] = [
    { templateId: t.id, difficulty: t.difficulties[0], correct: true, count: 15 },
    { templateId: t.id, difficulty: t.difficulties[0], correct: false, count: 5 },
    { templateId: t.id, difficulty: 3, correct: false, count: 2 },
    { templateId: 'retired-template', difficulty: 1, correct: true, count: 4 },
  ];
  const { rows, orphanAnswers } = templateQuality(TEMPLATES, groups, new Map([[t.id, { gate: cleanGate, sample: null }]]));

  it('has one row per template in curriculum order', () => {
    expect(rows.map((r) => r.templateId)).toEqual(TEMPLATES.map((x) => x.id));
  });

  it('aggregates answers per template and difficulty', () => {
    const row = rows[0];
    expect(row.answers).toBe(22);
    expect(row.correct).toBe(15);
    expect(row.accuracy).toBeCloseTo(15 / 22);
    const d0 = row.byDifficulty.find((d) => d.difficulty === t.difficulties[0])!;
    expect(d0).toEqual({ difficulty: t.difficulties[0], answers: 20, correct: 15, accuracy: 0.75 });
    expect(row.byDifficulty.find((d) => d.difficulty === 3)?.answers).toBe(2);
    expect(row.lessonTitle).not.toBe(row.lessonId);
    expect(row.objective.length).toBeGreaterThan(10);
  });

  it('counts answers for an unknown template instead of dropping them', () => {
    expect(orphanAnswers).toBe(4);
  });

  it('marks templates with no answers as unused, with no accuracy', () => {
    const unused = rows.filter((r) => r.answers === 0);
    expect(unused.length).toBe(TEMPLATES.length - 1);
    for (const r of unused) {
      expect(r.accuracy).toBeNull();
      expect(r.flags[0]).toBe('unused');
    }
  });
});

describe('gateCheck', () => {
  it('every curriculum template passes the gate on a fresh sample, with a readable sample question', () => {
    const next = seeds(20261222);
    for (const t of TEMPLATES) {
      const { gate, sample, sampleDifficulty } = gateCheck(t, next, 4);
      expect(gate.requested, t.id).toBe(4 * t.difficulties.length);
      expect(gate.failed, `${t.id}: ${gate.problems.join('; ')}`).toBe(0);
      expect(sample, t.id).not.toBeNull();
      expect(t.difficulties).toContain(sampleDifficulty);
      const view = sampleView(sample!);
      expect(view.prompt.length).toBeGreaterThan(10);
      expect(view.explanation.length).toBeGreaterThan(0);
      if (view.options) expect(view.options.filter((o) => o.correct), t.id).toHaveLength(1);
      if (view.format === 'numeric') expect(Number.isFinite(view.numeric?.answer)).toBe(true);
      if (view.format === 'ordering') expect(view.ordering?.length).toBeGreaterThan(1);
    }
  });

  it('counts rejected tries and failures from a generator that breaks', () => {
    const t = TEMPLATES[0];
    const broken = { ...t, generate: () => { throw new Error('boom'); } };
    const { gate, sample } = gateCheck(broken, seeds(1), 2);
    expect(gate.failed).toBe(2 * t.difficulties.length);
    expect(gate.rejectedTries).toBe(3 * 2 * t.difficulties.length);
    expect(gate.problems[0]).toMatch(/generate threw: boom/);
    expect(sample).toBeNull();
  });
});
