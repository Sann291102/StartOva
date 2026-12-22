'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Panel } from '@startova/ui';
import { learningApi } from '@/lib/learning-platform/api';
import { qk } from '@/lib/query/keys';
import { useSignedIn } from '@/lib/query/usePortfolio';
import type { DockPanelContentProps } from './types';

/** How many courses the dock panel lists. */
const ROWS = 3;

/**
 * Learning mini panel — continue-learning teaser for the dock, linking to
 * `/learning`.
 *
 * Shows the signed-in user's own course progress from `/learning/courses` (the
 * same response, under the same query key, that the Learning hub reads). It
 * used to show three made-up path names with made-up percentages (audit P0,
 * 2026-12-22). Signed out, it asks the visitor to sign in instead.
 */
export function LearningMiniPanel({ className, actions, collapsed }: DockPanelContentProps) {
  const signedIn = useSignedIn();
  const courses = useQuery({
    queryKey: qk.learning.courses(),
    queryFn: () => learningApi.courses(),
    enabled: signedIn,
  });

  const rows = (courses.data?.courses ?? []).slice(0, ROWS);

  return (
    <Panel title="Learning" className={className} actions={actions} collapsed={collapsed}>
      {!signedIn ? (
        <p className="text-xs text-muted">Sign in to see your course progress.</p>
      ) : courses.isLoading ? (
        <p className="text-xs text-faint">Loading…</p>
      ) : courses.isError ? (
        <p className="text-xs text-muted">Your course progress could not be loaded.</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-muted">No courses are available yet.</p>
      ) : (
        <div className="space-y-2" data-testid="learning-mini-progress">
          {rows.map((c) => (
            <div key={c.id}>
              <div className="flex items-baseline justify-between gap-2">
                <div className="truncate text-xs font-semibold text-text">{c.name}</div>
                <div className="shrink-0 font-mono text-[10px] tabular-nums text-faint">
                  {c.progress.completed}/{c.progress.total}
                </div>
              </div>
              <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-border2">
                <div className="h-full rounded-full bg-accent" style={{ width: `${c.progress.pct}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
      <Link href="/learning" className="mt-3 inline-block text-[11px] font-semibold text-accent hover:underline">
        Open Learning Hub →
      </Link>
    </Panel>
  );
}
