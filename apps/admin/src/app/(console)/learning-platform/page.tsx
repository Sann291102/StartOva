'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { admin, type LearningQuality, type LearningQualityFlag, type LearningQualityTemplate } from '@/lib/api';
import { Empty, Panel, Pill, Stat, Table, Td, Th } from '@/components/ui';

/**
 * Learning v2 question quality (Task 4D). Owner and admins only.
 *
 * This route was a scaffolded placeholder ("awaits its analytics API"); it is
 * now the first real Learning view in the console.
 *
 * Per question template: how learners did (answers and accuracy, by
 * difficulty, over a window) and how the generator does right now (a fresh
 * sample through the same quality gate learners' questions pass), with one
 * sample question and its answer so a person can read what it produces.
 * Aggregates only: no learner is named. Read-only: nothing here changes a
 * question or a learner's record.
 */

const WINDOWS = [7, 30, 90, 365];

const FLAG: Record<LearningQualityFlag, { label: string; tone: 'neutral' | 'good' | 'warn' | 'bad' | 'info' }> = {
  ok: { label: 'OK', tone: 'good' },
  unused: { label: 'No answers', tone: 'neutral' },
  'low-data': { label: 'Too few answers', tone: 'neutral' },
  'too-easy': { label: 'Too easy', tone: 'warn' },
  'too-hard': { label: 'Too hard', tone: 'bad' },
  'gate-rejections': { label: 'Gate rejections', tone: 'bad' },
};

const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v * 100)}%`);
const DIFF = ['', 'Foundation', 'Applied', 'Challenging'];

function needsLook(t: LearningQualityTemplate): boolean {
  return t.flags.some((f) => f === 'too-easy' || f === 'too-hard' || f === 'gate-rejections');
}

export default function LearningQualityPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<LearningQuality | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async (d: number) => {
    setLoading(true);
    setError(null);
    try {
      setData(await admin.learningQuality(d));
    } catch (err) {
      setData(null);
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(days);
  }, [days, load]);

  const rows = (data?.templates ?? []).filter((t) => !onlyFlagged || needsLook(t));

  return (
    <div className="space-y-4" data-testid="learning-quality">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[18px] font-semibold">Learning question quality</h1>
          <p className="max-w-3xl text-[12px] text-muted">
            Each quiz question comes from a template bound to one lesson objective. Here is how learners did on each template, and how its generator does through
            the quality gate right now. Aggregates only; no learner is named.
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[11.5px]">
          <span className="text-faint">Answers from the last</span>
          {WINDOWS.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setDays(w)}
              className={`rounded border px-2 py-0.5 ${w === days ? 'border-purple/50 text-purple' : 'border-white/10 text-muted hover:text-text'}`}
              data-testid={`lq-window-${w}`}
            >
              {w} days
            </button>
          ))}
        </div>
      </header>

      {error && (
        <Panel>
          <p className="px-4 py-3 text-[12px] text-down" data-testid="lq-error">
            Could not load question quality: {error}
          </p>
        </Panel>
      )}
      {loading && !data && <Empty>Loading…</Empty>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="lq-totals">
            <Stat label="Answers" value={data.totals.answers.toLocaleString('en-IN')} sub={`last ${data.windowDays} days`} />
            <Stat label="Accuracy" value={pct(data.totals.accuracy)} />
            <Stat label="Learners" value={data.totals.learners.toLocaleString('en-IN')} />
            <Stat label="Quizzes" value={data.totals.attemptsStarted.toLocaleString('en-IN')} sub={`${data.totals.attemptsFinished} finished`} />
            <Stat
              label="Templates to look at"
              value={`${data.totals.flagged} / ${data.totals.templates}`}
              tone={data.totals.flagged ? 'warn' : 'good'}
              sub={data.totals.flagged ? 'too easy, too hard or gate rejections' : 'none flagged'}
            />
          </div>

          <p className="text-[11px] text-faint" data-testid="lq-rules">
            Accuracy is judged from {data.thresholds.minAnswers} answers: {pct(data.thresholds.tooEasy)} or more is &ldquo;too easy&rdquo;, {pct(data.thresholds.tooHard)} or
            less is &ldquo;too hard&rdquo;. The generator sample ({data.gateSamplePerDifficulty} questions per difficulty, checked{' '}
            {new Date(data.gateCheckedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST) is flagged when any request never passed the gate
            or more than {pct(data.thresholds.gateRejection)} of tries were rejected.
            {data.totals.orphanAnswers > 0 && ` ${data.totals.orphanAnswers} answers belong to templates no longer in the curriculum.`}
          </p>

          <Panel
            title="Templates"
            subtitle="Click a row for its sample question, answer and the gate's reasons."
            right={
              <label className="flex items-center gap-1.5 text-[11.5px] text-muted">
                <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} data-testid="lq-only-flagged" />
                Only templates to look at
              </label>
            }
          >
            {rows.length === 0 ? (
              <Empty>{onlyFlagged ? 'No template is flagged.' : 'No templates.'}</Empty>
            ) : (
              <Table
                head={
                  <>
                    <Th>Template</Th>
                    <Th>Lesson / objective</Th>
                    <Th>Format</Th>
                    <Th className="text-right">Answers</Th>
                    <Th className="text-right">Accuracy</Th>
                    <Th>By difficulty</Th>
                    <Th className="text-right">Gate</Th>
                    <Th>Flags</Th>
                  </>
                }
              >
                {rows.map((t) => (
                  <Fragment key={t.templateId}>
                    <tr
                      className="cursor-pointer hover:bg-white/[0.03]"
                      onClick={() => setOpen(open === t.templateId ? null : t.templateId)}
                      data-testid="lq-row"
                      data-template={t.templateId}
                    >
                      <Td className="font-mono text-[11px]">{t.templateId}</Td>
                      <Td className="max-w-[360px] truncate" title={`${t.lessonTitle}: ${t.objective}`}>
                        <span className="text-text">{t.lessonTitle}</span>
                        <span className="text-faint"> · {t.objective}</span>
                      </Td>
                      <Td>{t.format}</Td>
                      <Td className="num text-right">{t.answers}</Td>
                      <Td className="num text-right">{pct(t.accuracy)}</Td>
                      <Td className="text-[11px] text-muted">
                        {t.byDifficulty.map((d) => `${DIFF[d.difficulty] ?? d.difficulty}: ${d.answers ? `${pct(d.accuracy)} of ${d.answers}` : '—'}`).join(' · ')}
                      </Td>
                      <Td className="num text-right" title={t.gate.problems.join('\n')}>
                        {t.gate.failed > 0 ? `${t.gate.failed} failed` : `${t.gate.rejectedTries} rejected`} / {t.gate.requested}
                      </Td>
                      <Td>
                        <span className="flex gap-1">
                          {t.flags.map((f) => (
                            <Pill key={f} tone={FLAG[f].tone}>
                              {FLAG[f].label}
                            </Pill>
                          ))}
                        </span>
                      </Td>
                    </tr>
                    {open === t.templateId && (
                      <tr>
                        <td colSpan={8} className="border-b border-white/[0.06] bg-white/[0.015] px-4 py-3">
                          <SampleView t={t} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </Table>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

function SampleView({ t }: { t: LearningQualityTemplate }) {
  const s = t.sample;
  return (
    <div className="grid gap-3 text-[12px] md:grid-cols-[2fr_1fr]" data-testid="lq-sample">
      <div className="space-y-1.5 whitespace-normal">
        <div className="text-[10.5px] uppercase tracking-[0.1em] text-faint">
          Sample question{s ? ` · ${DIFF[s.difficulty] ?? s.difficulty} · ${s.format}` : ''}
        </div>
        {!s ? (
          <p className="text-down">The generator produced no question that passed the gate in this sample.</p>
        ) : (
          <>
            <p className="font-medium text-text">{s.prompt}</p>
            {s.scenario && <p className="text-muted">{s.scenario}</p>}
            {s.options && (
              <ul className="space-y-1">
                {s.options.map((o, i) => (
                  <li key={i} className={o.correct ? 'text-up' : 'text-muted'}>
                    {o.correct ? '✓ ' : '• '}
                    {o.text}
                    <span className="block pl-4 text-[11px] text-faint">{o.explanation}</span>
                  </li>
                ))}
              </ul>
            )}
            {s.numeric && (
              <p className="text-up">
                Answer: {s.numeric.answer}
                {s.numeric.unit ? ` ${s.numeric.unit}` : ''} (accepted within ±{s.numeric.tolerance})
              </p>
            )}
            {s.ordering && (
              <ol className="list-decimal pl-5 text-up">
                {s.ordering.map((o) => (
                  <li key={o}>{o}</li>
                ))}
              </ol>
            )}
            <p className="text-muted">
              <span className="text-faint">Shown after answering: </span>
              {s.explanation}
            </p>
          </>
        )}
      </div>
      <div className="space-y-1.5 whitespace-normal">
        <div className="text-[10.5px] uppercase tracking-[0.1em] text-faint">Quality gate</div>
        <p className="text-muted">
          {t.gate.requested} questions requested, {t.gate.rejectedTries} tries rejected, {t.gate.failed} never passed.
        </p>
        {t.gate.problems.length > 0 ? (
          <ul className="list-disc space-y-0.5 pl-5 text-down">
            {t.gate.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : (
          <p className="text-up">No rejections in this sample.</p>
        )}
        <div className="pt-1 text-[10.5px] uppercase tracking-[0.1em] text-faint">Concept</div>
        <p className="text-muted">{t.concept || '—'}</p>
      </div>
    </div>
  );
}
