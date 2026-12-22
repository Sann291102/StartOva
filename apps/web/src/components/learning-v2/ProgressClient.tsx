'use client';

import Link from 'next/link';
import { Badge, Card } from '@startova/ui';
import { useLearningAnalytics } from '@/lib/learning-v2/api';
import type { ConceptStat } from '@/lib/learning-v2/types';

/**
 * Learning progress from real answers (`/learning/v2/analytics`): attempts,
 * accuracy, lessons read and passed, strong and weak concepts, per-lesson
 * results and recommended next lessons. Nothing here is estimated: an empty
 * history shows as empty.
 */

const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const conceptName = (c: string) => c.replace(/-/g, ' ');

export function ProgressClient() {
  const q = useLearningAnalytics();
  if (q.isError && !q.data) {
    return (
      <Shell>
        <p className="text-[13px] text-muted">
          Could not load your progress.{' '}
          <button type="button" onClick={() => void q.refetch()} className="font-semibold text-accent underline underline-offset-2">
            Try again
          </button>
        </p>
      </Shell>
    );
  }
  if (!q.data) return <Shell><p className="text-[13px] text-muted">Loading…</p></Shell>;
  const a = q.data;
  const studied = a.lessons.filter((l) => l.read || l.attempts > 0);

  return (
    <Shell>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="progress-stats">
        <Stat label="Quiz attempts" value={String(a.attempts)} testId="stat-attempts" />
        <Stat label="Accuracy" value={pct(a.accuracy)} hint={`${a.answered} answers`} testId="stat-accuracy" />
        <Stat label="Lessons passed" value={`${a.lessonsPassed} / ${a.lessonsTotal}`} hint={`${a.thresholds.passPct}% on a quiz`} testId="stat-passed" />
        <Stat label="Lessons read" value={String(a.lessonsRead)} testId="stat-read" />
      </div>

      <div className="rounded-card border border-border bg-card px-4 py-3 text-[12px]">
        <div className="flex items-center gap-3">
          <span className="text-muted">Overall progress</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-border2">
            <div className="h-full rounded-full bg-accent" style={{ width: `${a.progressPct}%` }} />
          </div>
          <span className="font-semibold text-text">{a.progressPct}%</span>
        </div>
      </div>

      {a.answered === 0 ? (
        <Card title="No quiz answers yet" data-testid="progress-empty">
          <p className="text-[12.5px] text-muted">
            Strong and weak concepts appear once you have answered a few questions. <Link href="/learning" className="font-semibold text-accent hover:underline">Pick a lesson</Link> to start.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <ConceptCard
            title="Strong concepts"
            subtitle={`${Math.round(a.thresholds.strong.accuracy * 100)}%+ over ${a.thresholds.strong.minAnswers}+ recent answers`}
            items={a.strongConcepts}
            empty="None yet."
            tone="positive"
            testId="progress-strong"
          />
          <ConceptCard
            title="Concepts to review"
            subtitle={`under ${Math.round(a.thresholds.weak.accuracy * 100)}% over ${a.thresholds.weak.minAnswers}+ recent answers`}
            items={a.weakConcepts}
            empty="Nothing below the review line."
            tone="warning"
            testId="progress-weak"
          />
        </div>
      )}

      {a.recommendations.length > 0 && (
        <Card title="Recommended next" data-testid="progress-recommendations">
          <ul className="space-y-1.5">
            {a.recommendations.map((r) => (
              <li key={r.lessonId} className="text-[12.5px]">
                <Link href={`/learning/lessons/${r.lessonId}`} className="font-semibold text-accent hover:underline">{r.title}</Link>
                {r.locked && <span className="ml-1 text-amber">(Learning Pro)</span>}
                <span className="text-muted"> · {r.reason}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {studied.length > 0 && (
        <Card title="Lessons you have studied" data-testid="progress-lessons">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-left text-faint">
                <th className="py-1 font-medium">Lesson</th>
                <th className="py-1 text-right font-medium">Attempts</th>
                <th className="py-1 text-right font-medium">Accuracy</th>
                <th className="py-1 text-right font-medium">Best</th>
                <th className="py-1 text-right font-medium">Last</th>
                <th className="py-1 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {studied.map((l) => (
                <tr key={l.lessonId} className="border-t border-border">
                  <td className="py-1.5 pr-2">
                    <Link href={`/learning/lessons/${l.lessonId}`} className="text-text hover:text-accent">{l.title}</Link>
                  </td>
                  <td className="py-1.5 text-right font-mono">{l.attempts}</td>
                  <td className="py-1.5 text-right font-mono">{pct(l.accuracy)}</td>
                  <td className="py-1.5 text-right font-mono">{l.bestScorePct == null ? '—' : `${l.bestScorePct}%`}</td>
                  <td className="py-1.5 text-right font-mono">{l.lastScorePct == null ? '—' : `${l.lastScorePct}%`}</td>
                  <td className="py-1.5 text-right">{l.passed ? <Badge tone="positive" className="px-1.5 py-0 text-[9px]">Passed</Badge> : l.read ? 'Read' : 'Started'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </Shell>
  );
}

function Stat({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId: string }) {
  return (
    <div className="rounded-card border border-border bg-card px-3 py-2.5" data-testid={testId}>
      <p className="text-[11px] text-faint">{label}</p>
      <p className="text-lg font-bold text-text">{value}</p>
      {hint && <p className="text-[10.5px] text-faint">{hint}</p>}
    </div>
  );
}

function ConceptCard({ title, subtitle, items, empty, tone, testId }: { title: string; subtitle: string; items: ConceptStat[]; empty: string; tone: 'positive' | 'warning'; testId: string }) {
  return (
    <Card title={title} subtitle={subtitle} data-testid={testId}>
      {items.length === 0 ? (
        <p className="text-[12.5px] text-muted">{empty}</p>
      ) : (
        <ul className="space-y-1">
          {items.map((c) => (
            <li key={c.concept} className="flex items-center justify-between text-[12.5px]">
              <span className="capitalize text-text">{conceptName(c.concept)}</span>
              <Badge tone={tone} className="px-1.5 py-0 text-[10px]">
                {Math.round(c.accuracy * 100)}% of {c.answered}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[1000px] space-y-4 p-4">
      <div>
        <Link href="/learning" className="text-[12px] text-accent hover:underline">← Learning</Link>
        <h1 className="mt-1 text-lg font-bold text-text">Your learning progress</h1>
        <p className="text-[12.5px] text-muted">From your actual quiz answers. Concept accuracy uses your most recent answers, so improvement shows.</p>
      </div>
      {children}
    </div>
  );
}
