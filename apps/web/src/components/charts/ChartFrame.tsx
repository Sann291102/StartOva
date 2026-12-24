'use client';

import dynamic from 'next/dynamic';
import { Skeleton, cn } from '@startova/ui';
import type { VelaChartViewProps } from './vela/VelaChartView';
import { VelaErrorBoundary } from './vela/VelaErrorBoundary';

const Chart = dynamic(() => import('./vela/VelaChartView').then((m) => m.VelaChartView), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" />,
});

/**
 * The one way to put a chart on a page.
 *
 * The chart engine is the largest script of the website (about 400 KB), so it is
 * fetched only when a chart is really shown. The frame has its final height from
 * the first paint, so nothing below it moves when the chart arrives. If the
 * script cannot be fetched, the frame says so and the page goes on working.
 */
export function ChartFrame({ height = 320, className, ...props }: VelaChartViewProps) {
  return (
    <div className={cn('isolate', className)} style={{ height }} data-chart-frame="">
      <VelaErrorBoundary height={height}>
        <Chart height={height} {...props} />
      </VelaErrorBoundary>
    </div>
  );
}
