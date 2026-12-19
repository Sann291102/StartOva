import type { ChartContext } from '../store/workspaceStore';

/**
 * The one line that says what Tara is looking at.
 *
 * ── WHY THIS IS A PURE FUNCTION AND NOT JSX ────────────────────────────────
 *
 * It is the user-facing claim "I can see BTCUSDT on 15m with 240 bars", and a
 * claim that is wrong is worse than no claim: it is the whole point of the
 * line that it can be checked against the screen. So it is unit-testable
 * without a browser, exactly as `verify.ts` is and for the same reason.
 *
 * ── WHAT IT MUST NEVER DO ──────────────────────────────────────────────────
 *
 * Fill a gap. No chart means "No chart open", not a remembered one; an embed
 * says so rather than describing bars nobody has; a historical series is not
 * called live. Every branch here exists because the alternative was a sentence
 * that reads fine and is false.
 */
export function chartContextLine(
  context: ChartContext | null,
  appliedNames: readonly string[],
): string {
  // Deliberately NOT "no chart open". Sentinel puts three charts side by side
  // — an index and two option contracts — and registers none of them: there
  // is no single "the chart" there to point at, and the two option series are
  // rescaled by `sanitizeOptionCandles` before they are drawn. Telling someone
  // looking straight at three charts that none is open is a false statement
  // about their screen. What is true, everywhere, is that she is reading none.
  if (!context) return 'Not reading a chart right now — open one on Trade or Markets.';

  const where = `${context.symbol}${context.venue ? ` · ${context.venue}` : ''} · ${context.timeframe}`;

  if (context.surface === 'embed') {
    // Deliberately says nothing about bars or indicators: both are inside a
    // cross-origin iframe and neither is knowable from here. Saying "0 bars"
    // would be a measurement nobody took.
    return `${where} · TradingView's chart — I can't read or draw on this one`;
  }

  const bars = `${context.barCount} bar${context.barCount === 1 ? '' : 's'}`;
  const feed = context.dataMode === 'live' ? 'live' : 'historical';

  if (!context.drawable) {
    // A chart we can read but cannot mark — today, an option contract chart,
    // whose drawing layer is keyed to the underlying series. "Nothing applied"
    // would be literally true and would read as an invitation; the drawing it
    // invited would land on bars that are not on screen.
    return `${where} · ${bars} · ${feed} · I can read this one but can't draw on it`;
  }

  const applied = appliedNames.length ? appliedNames.join(', ') : 'nothing applied';

  return `${where} · ${bars} · ${feed} · ${applied}`;
}
