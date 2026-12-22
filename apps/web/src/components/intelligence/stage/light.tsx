import type { ReactNode } from 'react';

/** The market stage's light look, matching the canvas palette in lib/intelligence/stage/engine.ts. */
export const STAGE = {
  page: 'bg-[#fbfcfc] text-[#101715]',
  muted: 'text-[#53615b]',
  up: 'text-[#067a52]',
  down: 'text-[#c3203f]',
  control:
    'h-8 rounded border border-[#b9c4bf] bg-white px-2.5 text-[13px] text-[#101715] hover:border-[#53615b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#3a3fc4] disabled:opacity-50',
} as const;

const TAG = {
  plain: 'border-[#d3dbd7] text-[#53615b]',
  good: 'border-[#067a52]/40 bg-[#e0f3ea] text-[#045c3d]',
  warn: 'border-[#b45309]/40 bg-[#fff3e0] text-[#8a3f06]',
  bad: 'border-[#c3203f]/40 bg-[#fbe4e8] text-[#9c1731]',
} as const;

export type TagTone = keyof typeof TAG;

export function Tag({ tone = 'plain', testId, title, children }: { tone?: TagTone; testId?: string; title?: string; children: ReactNode }) {
  return (
    <span data-testid={testId} title={title} className={`inline-flex items-center whitespace-nowrap rounded border px-1.5 py-0.5 text-[12px] ${TAG[tone]}`}>
      {children}
    </span>
  );
}

/** One line across the stage saying what is wrong and what the screen shows meanwhile. */
export function Notice({ testId, feed, children }: { testId: string; feed?: string; children: ReactNode }) {
  return (
    <p role="status" data-testid={testId} data-feed={feed} className="border-t border-[#b45309]/30 bg-[#fff3e0] px-3 py-1.5 text-[13px] text-[#6f3305]">
      {children}
    </p>
  );
}
