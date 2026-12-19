import { notFound } from 'next/navigation';
import { ChartHarness } from './ChartHarness';

/**
 * A dev-only bench for the chart drawing layer.
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 *
 * `lib/charts/drawings.ts` is asserted by unit tests, but those tests inject
 * fake coordinate converters. Nothing had ever checked the other half: that a
 * `ChartDrawing` handed to `ChartDrawingsPrimitive` actually becomes pixels on
 * a real lightweight-charts canvas. The note in
 * `Patterns/2026-08-14 - Tara chart drawings` says so plainly — "not yet driven
 * in a browser — no zone has been seen rendered."
 *
 * The real chart lives at `/trade?symbol=BTCUSDT`, which needs the API, a
 * session, Binance klines and a workspace around it. That is the right place to
 * prove the FEATURE works, and a Playwright journey does it. It is a terrible
 * place to iterate on canvas geometry, because every edit costs a login.
 *
 * So: fixture candles, no API, no auth, no store — the shortest path from a
 * drawing object to a painted pixel. Each new drawing kind lands here first.
 *
 * ── GATED OUT OF PRODUCTION ────────────────────────────────────────────────
 *
 * `notFound()` rather than a middleware rule or a build-time exclude, because
 * the gate must live in the same file as the page: a route that renders
 * internal scaffolding to the public internet is the kind of thing that stops
 * being obvious the moment the check is somewhere else.
 */
export default function ChartHarnessPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <ChartHarness />;
}
