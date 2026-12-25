import { describe, expect, it } from 'vitest';
import { RULEBOOK, findInstitutionalSetups } from '@startova/strategy-core';
import { evaluateCompliance } from '../../ai/compliance/compliance.rules';
import { ILLUSTRATION_IDS, illustration } from './charts';
import { LESSONS, TEMPLATES, curriculumProblems, templatesForLesson } from './index';
import { chartProblems, checkQuestion, generateChecked, regenerate } from './quality';
import { seededRng } from './rng';
import type { GeneratedQuestion, QuestionTemplate } from './types';

/**
 * Learning v2 curriculum (Task 4). These tests are the evidence that every
 * question a learner can be shown is correct by construction: each template
 * is run across many seeds at every difficulty it supports, and every result
 * must pass the quality gate on the first try.
 */

const SEEDS = 150;

function lessonText(): string[] {
  const out: string[] = [];
  for (const l of LESSONS) {
    out.push(l.title, l.summary, ...l.commonMistakes);
    for (const o of l.objectives) out.push(o.text);
    for (const s of l.sections) out.push(s.heading, ...s.paragraphs, ...(s.points ?? []));
    for (const k of l.keyTerms) out.push(k.term, k.meaning);
  }
  return out;
}

describe('curriculum structure', () => {
  it('has no structural problems (every objective has a template, every template a stated objective)', () => {
    expect(curriculumProblems()).toEqual([]);
  });

  it('covers every topic the Learning requirement names, across all three tracks', () => {
    const topics = new Set(LESSONS.map((l) => l.topic));
    for (const t of ['candlesticks', 'support-resistance', 'trend', 'market-structure', 'smart-money-concepts', 'liquidity', 'order-blocks', 'fair-value-gaps', 'indicators', 'options', 'risk-management']) {
      expect(topics.has(t as never), t).toBe(true);
    }
    expect(new Set(LESSONS.map((l) => l.track))).toEqual(new Set(['beginner', 'intermediate', 'advanced']));
  });

  it('every lesson has at least two templates and more than one question format', () => {
    for (const l of LESSONS) {
      const ts = templatesForLesson(l.id);
      expect(ts.length, l.id).toBeGreaterThanOrEqual(2);
      expect(new Set(ts.map((t) => t.format)).size, l.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('all lesson text passes the advice compliance gate', () => {
    const blocked = lessonText().filter((t) => evaluateCompliance(t).decision !== 'allow');
    expect(blocked).toEqual([]);
  });

  it('every illustration is synthetic, well formed and compliant', () => {
    for (const id of ILLUSTRATION_IDS) {
      const chart = illustration(id)!;
      expect(chart, id).not.toBeNull();
      expect(chartProblems(chart), id).toEqual([]);
      for (const a of chart.annotations) expect(evaluateCompliance(a.label).decision, `${id}: ${a.label}`).toBe('allow');
      expect(evaluateCompliance(chart.caption).decision, id).toBe('allow');
    }
  });
});

describe('the seven steps are taught as the agents trade them', () => {
  const chart = illustration('seven-steps')!;
  const bars = chart.candles.map((c, i) => ({ t: Date.UTC(2026, 11, 21, 3, 45) + i * 300_000, ...c, v: 1 }));
  it('the drawn chart is one complete setup by the rulebook itself, with the zones where the lesson draws them', () => {
    const s = findInstitutionalSetups(bars, { side: 'long' }).find((x) => x.state === 'returned')!;
    const zone = (label: string) => chart.annotations.find((a) => a.kind === 'zone' && a.label === label);
    expect(zone('6 Order block')).toMatchObject({ top: s.block!.top, bottom: s.block!.bottom });
    expect(zone('5 Fair value gap')).toMatchObject({ top: s.gap!.top, bottom: s.gap!.bottom });
    const mark = (word: string) => bars[(chart.annotations.find((a) => a.kind === 'marker' && a.label.startsWith(word)) as { index: number }).index].t;
    expect([mark('2'), mark('4'), mark('7')]).toEqual([s.sweep.at, s.structure!.at, s.returnedAt]);
  });
  it('the numbers in the text are the numbers of the rulebook', () => {
    const text = LESSONS.find((l) => l.id === 'institutional-steps')!.sections.flatMap((s) => [...s.paragraphs, ...(s.points ?? [])]).join(' ');
    expect(text).toContain(`within ${RULEBOOK.poolAtr} ATR`);
    expect(text).toContain(`more than ${RULEBOOK.sweepAtr} ATR below`);
    expect(text).toContain(`at least ${RULEBOOK.moveAtr} ATR within six candles`);
    expect(RULEBOOK.moveBars).toBe(6);
    expect(RULEBOOK.swingBars).toBe(2);
  });
});

describe('question templates', () => {
  for (const t of TEMPLATES) {
    for (const d of t.difficulties) {
      it(`${t.id} at difficulty ${d} passes the gate for ${SEEDS} seeds`, () => {
        const failures: string[] = [];
        for (let seed = 1; seed <= SEEDS; seed++) {
          const res = checkQuestion(t, t.generate(seededRng(seed * 7919 + d), d), d);
          if (!res.ok) failures.push(`seed ${seed}: ${res.problems.join('; ')}`);
        }
        expect(failures.slice(0, 5)).toEqual([]);
      });
    }
  }

  it('produces different scenarios across seeds (no fixed question bank)', () => {
    for (const t of TEMPLATES) {
      const d = t.difficulties[0];
      const seen = new Set<string>();
      for (let seed = 1; seed <= 30; seed++) {
        const q = t.generate(seededRng(seed), d);
        seen.add(JSON.stringify([q.prompt, q.scenario, q.chart?.candles, q.options?.map((o) => o.text), q.numeric?.answer, q.ordering?.map((o) => o.text)]));
      }
      // Statement pools are small by design; computed scenarios must vary widely.
      const min = t.format === 'true-false' ? 3 : 10;
      expect(seen.size, t.id).toBeGreaterThanOrEqual(min);
    }
  });

  it('rebuilds a question exactly from its seed', () => {
    for (const t of TEMPLATES) {
      const d = t.difficulties[t.difficulties.length - 1];
      expect(JSON.stringify(regenerate(t, d, 424242))).toEqual(JSON.stringify(regenerate(t, d, 424242)));
    }
  });
});

describe('quality gate rejects bad questions', () => {
  const t = TEMPLATES.find((x) => x.format === 'multiple-choice')!;
  const good = () => t.generate(seededRng(99), t.difficulties[0]);

  it('accepts a good question', () => {
    expect(checkQuestion(t, good(), t.difficulties[0]).ok).toBe(true);
  });

  it('rejects a wrong answer key', () => {
    const q = good();
    const wrong = q.options!.find((o) => o.key !== q.correctKey)!.key;
    const res = checkQuestion(t, { ...q, correctKey: wrong }, t.difficulties[0]);
    expect(res.ok).toBe(false);
    expect(res.problems.join(' ')).toMatch(/independent solve/);
  });

  it('rejects duplicate options', () => {
    const q = good();
    const opts = q.options!.map((o, i) => (i === 1 ? { ...o, text: q.options![0].text } : o));
    expect(checkQuestion(t, { ...q, options: opts }, t.difficulties[0]).problems.join(' ')).toMatch(/duplicate option text/);
  });

  it('rejects advice-shaped text', () => {
    const q = good();
    const res = checkQuestion(t, { ...q, explanation: 'You should buy RELIANCE above 1400 with a stop-loss at 1380.' }, t.difficulties[0]);
    expect(res.problems.join(' ')).toMatch(/compliance blocked/);
  });

  it('rejects a missing value in text', () => {
    const q = good();
    expect(checkQuestion(t, { ...q, prompt: 'What is the body of a candle that closed at NaN?' }, t.difficulties[0]).ok).toBe(false);
  });

  it('rejects a non-synthetic or malformed chart', () => {
    const q = good();
    const bad = { synthetic: false, caption: 'x', candles: [{ o: 10, h: 9, l: 8, c: 9.5 }], annotations: [] } as unknown as GeneratedQuestion['chart'];
    const problems = checkQuestion(t, { ...q, chart: bad }, t.difficulties[0]).problems.join(' ');
    expect(problems).toMatch(/not marked synthetic/);
    expect(problems).toMatch(/malformed/);
  });

  it('rejects an objective the lesson does not state', () => {
    const q = good();
    expect(checkQuestion(t, { ...q, objectiveId: 'made-up-objective' }, t.difficulties[0]).problems.join(' ')).toMatch(/objective not stated/);
  });

  it('rejects a numeric mistake that would be graded correct, and a loose tolerance', () => {
    const nt = TEMPLATES.find((x) => x.format === 'numeric')!;
    const q = nt.generate(seededRng(5), nt.difficulties[0]);
    const n = q.numeric!;
    const res = checkQuestion(nt, { ...q, numeric: { ...n, tolerance: Math.abs(n.answer) + 100, mistakes: [{ value: n.answer, explanation: 'x' }] } }, nt.difficulties[0]);
    expect(res.problems.join(' ')).toMatch(/tolerance/);
    expect(res.problems.join(' ')).toMatch(/graded correct/);
  });

  it('regenerates with a new seed when a question fails, and reports the failure', () => {
    let calls = 0;
    const flaky: QuestionTemplate = {
      ...t,
      generate(rng, d) {
        calls++;
        const q = t.generate(rng, d);
        return calls === 1 ? { ...q, correctKey: 'nope' } : q;
      },
    };
    const failures: string[] = [];
    let seed = 10;
    const res = generateChecked(flaky, t.difficulties[0], () => seed++, (f) => failures.push(f.templateId));
    expect(res).not.toBeNull();
    expect(failures).toEqual([t.id]);
  });

  it('gives up after the try limit instead of showing a broken question', () => {
    const broken: QuestionTemplate = { ...t, generate: (rng, d) => ({ ...t.generate(rng, d), correctKey: 'nope' }) };
    let seed = 1;
    expect(generateChecked(broken, t.difficulties[0], () => seed++)).toBeNull();
  });

  it('stops a generator that never finishes', () => {
    const endless: QuestionTemplate = {
      ...t,
      generate(rng) {
        for (;;) rng.next();
      },
    };
    let seed = 1;
    const failures: string[][] = [];
    expect(generateChecked(endless, t.difficulties[0], () => seed++, (f) => failures.push(f.problems))).toBeNull();
    expect(failures[0][0]).toMatch(/budget/);
  });
});
