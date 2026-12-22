'use client';

import { Card } from '@startova/ui';
import { useLessonExamples } from '@/lib/learning-v2/api';
import { exampleProvenance } from '@/lib/learning-v2/history-format';
import { IllustrationChart } from './IllustrationChart';

/**
 * "From real market history" (Task 4D): the lesson's idea on real past
 * candles from the stored record, found by the same rules the lesson teaches.
 * Each chart says what it is (Historical), which instrument, exchange,
 * timeframe and dates it covers, and where the candles came from. When the
 * stored candles hold no clear example the section says so; nothing is drawn
 * in its place.
 */

export function HistoricalExamples({ lessonId }: { lessonId: string }) {
  const q = useLessonExamples(lessonId, true);

  if (q.isPending) return null;
  if (q.isError) {
    return (
      <p className="text-[12px] text-faint" data-testid="lesson-history-error">
        Historical examples could not be loaded.{' '}
        <button type="button" onClick={() => void q.refetch()} className="font-semibold text-accent underline underline-offset-2">
          Try again
        </button>
      </p>
    );
  }
  const data = q.data;
  if (data.unavailable?.reason === 'not_applicable') return null;

  return (
    <section className="space-y-2" data-testid="lesson-history">
      <h2 className="text-[15px] font-bold text-text">From real market history</h2>
      <p className="max-w-3xl text-[12.5px] text-muted">{data.note}</p>
      {data.unavailable && (
        <Card data-testid="lesson-history-unavailable">
          <p className="text-[12.5px] text-muted">{data.unavailable.message}</p>
        </Card>
      )}
      {data.examples.map((e) => (
        <div key={`${e.symbol}-${e.timeframe}-${e.from}`} className="space-y-1.5" data-testid="history-example" data-symbol={e.symbol} data-timeframe={e.timeframe}>
          <h3 className="text-[13.5px] font-semibold text-text">{e.title}</h3>
          <p className="text-[11.5px] text-faint" data-testid="history-provenance">{exampleProvenance(e)}</p>
          <IllustrationChart chart={e} variant="historical" testId="history-chart" />
          {/* The anatomy example's caption points at its measurements, so they start open. */}
          <details open={e.kind === 'candle-anatomy'} className="rounded-lg border border-border bg-card px-3 py-2 text-[12px]">
            <summary className="cursor-pointer font-semibold text-text">How this was found</summary>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-muted" data-testid="history-working">
              {e.working.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </details>
        </div>
      ))}
    </section>
  );
}
