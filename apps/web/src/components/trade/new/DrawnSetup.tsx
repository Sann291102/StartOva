'use client';

import type { SetupView } from '@/lib/trade/setup';
import { useDrawnSetup } from '@/lib/trade/useDrawnSetup';

/** Has nothing to show of its own: it draws on the open chart. A part, so the page can fetch it with the chart and not before. */
export function DrawnSetup({ setup, seriesKey, again }: { setup: SetupView | null; seriesKey: string | null; again: number }) {
  useDrawnSetup(setup, seriesKey, again);
  return null;
}
