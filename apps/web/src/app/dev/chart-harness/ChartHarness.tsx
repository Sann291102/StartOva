'use client';

import { useMemo, useState } from 'react';
import type { Candle } from '@startova/types';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { candleTime, type ChartDrawing } from '@/lib/charts/drawings';
import { DETECTORS } from '@/lib/charts/detectors';
import { getVelaController, libraryIndicator, VELA_INDICATOR_ALIASES } from '@/lib/charts/vela/chartControl';
import { isRefusal, supportResistance } from '@startova/indicators';
import { summarizeIndicator, toIndicatorDrawings } from '@/lib/charts/indicatorDrawings';

/**
 * Fixture bars, generated from a fixed seed.
 *
 * Deterministic on purpose: a harness whose bars change on every reload cannot
 * tell "my geometry is wrong" from "the data moved". The two deliberate jumps
 * exist so the REAL detector has real gaps to find — the alternative is
 * hand-writing zone objects, which would test the painter against drawings no
 * detector would ever produce.
 *
 * Shaped like BTCUSDT on 15m, because that is the chart this work is aimed at.
 */
function makeCandles(count = 120): Candle[] {
  let seed = 7;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  const start = Date.UTC(2026, 10, 1, 0, 0, 0);
  const out: Candle[] = [];
  let price = 44_000;

  for (let i = 0; i < count; i++) {
    // Bar 23 gaps up, bar 71 gaps down. Each is the MIDDLE of its three-bar
    // pattern, which is what `detectFVG` looks at (a = i, c = i + 2).
    const jump = i === 23 ? 430 : i === 71 ? -470 : 0;
    const open = price;

    // Small bodies, generous wicks. A three-bar gap needs the middle bar to
    // clear the first bar's high and the third's low, so wicks wider than a
    // typical body make an ACCIDENTAL gap rare — which is the point. An
    // earlier version of this generator produced 28 of them in 120 bars and
    // the chart became unreadable: every zone overlapped every other, and a
    // misplaced one would have been impossible to spot.
    const close = open + Math.sin(i / 11) * 5 + (rand() - 0.5) * 9 + jump;
    const high = Math.max(open, close) + 4 + rand() * 11;
    const low = Math.min(open, close) - 4 - rand() * 11;

    out.push({
      timestamp: new Date(start + i * 15 * 60_000),
      open,
      high,
      low,
      close,
      volume: 40 + rand() * 160,
    });
    price = close;
  }

  return out;
}

/**
 * Two hand-built drawings exercising the kinds no detector emits yet.
 *
 * Both are derived from the fixture rather than hardcoded prices, so they stay
 * on-screen if the generator is ever retuned — a drawing pinned to a price the
 * bars no longer reach resolves to null and silently proves nothing.
 */
function manualDrawings(candles: readonly Candle[]): ChartDrawing[] {
  if (candles.length < 40) return [];

  // The highest bar of the opening stretch, treated as resistance. Its own bar
  // time is the level's first evidence, which is exactly what `fromTime` means.
  const opening = candles.slice(0, 20);
  const peak = opening.reduce((best, c) => (c.high > best.high ? c : best), opening[0]);

  // A swing leg: lowest low of the first half, up to the highest high after it.
  const firstHalf = candles.slice(0, Math.floor(candles.length / 2));
  const trough = firstHalf.reduce((best, c) => (c.low < best.low ? c : best), firstHalf[0]);
  const after = candles.filter((c) => c.timestamp > trough.timestamp);
  const crest = after.reduce((best, c) => (c.high > best.high ? c : best), after[0]);

  return [
    {
      kind: 'level',
      id: 'harness:resistance',
      tag: 'user',
      direction: 'bearish',
      label: `Resistance ${peak.high.toFixed(0)}`,
      price: peak.high,
      fromTime: candleTime(peak),
    },
    {
      kind: 'line',
      id: 'harness:swing-leg',
      tag: 'trendline',
      direction: 'bullish',
      label: 'Swing leg',
      from: { time: candleTime(trough), price: trough.low },
      to: { time: candleTime(crest), price: crest.high },
    },
  ];
}

/** Every indicator Tara can name, switched on, read and switched off again on this chart. */
async function tryIndicators(): Promise<string[]> {
  const chart = getVelaController('harness|15m');
  if (!chart) return ['no chart'];
  const out: string[] = [];
  for (const { id: name } of VELA_INDICATOR_ALIASES) {
    const { type, inputs } = libraryIndicator(name);
    const added = chart.addIndicator(type, inputs);
    const { id } = added;
    let read = id ? chart.read(id) : null;
    for (let i = 0; i < 40 && !read?.lines.some((l) => l.points.length); i++) {
      await new Promise((r) => setTimeout(r, 25));
      read = id ? chart.read(id) : null;
    }
    const lines = read?.lines.map((l) => `${l.name}=${l.points.findLast((p) => p.value !== null)?.value?.toFixed(2) ?? 'none'}`) ?? [];
    out.push(`${name} | ${added.ok ? 'on' : added.error} | ${read?.overlay ? 'price' : 'pane'} | ${lines.join(', ')}`);
    chart.removeIndicator(type);
  }
  return out;
}

const SHELL = 'min-h-screen bg-[var(--bg)] text-[var(--text)] p-6 space-y-4';
const CARD = 'rounded-xl border border-[var(--border)] bg-[var(--card)] p-4';
const BTN = 'rounded-lg border border-[var(--border2)] px-3 py-1.5 text-sm hover:bg-[var(--bg)]';

export function ChartHarness() {
  const candles = useMemo(() => makeCandles(), []);
  const [showFvg, setShowFvg] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [showLevels, setShowLevels] = useState(true);
  /** Rupees added to the last price, to see that a new price does not start the star again. */
  const [tick, setTick] = useState(0);
  const [tried, setTried] = useState<string[]>([]);

  const lastPrice = candles.length ? candles[candles.length - 1].close : null;

  // The detector is run here exactly as `useChartDrawings` runs it, so what is
  // painted below came through the production code path and not a shortcut.
  const fvg = useMemo(() => DETECTORS.fvg.run(candles, lastPrice), [candles, lastPrice]);
  const manual = useMemo(() => manualDrawings(candles), [candles]);

  // The catalogue entry, run exactly as the assistant action will run it.
  const sr = useMemo(() => supportResistance.run(candles), [candles]);
  const srDrawings = useMemo(
    () => (isRefusal(sr) ? [] : toIndicatorDrawings(sr, candles)),
    [sr, candles],
  );

  const drawings = useMemo(
    () => [
      ...(showFvg ? fvg.drawings : []),
      ...(showManual ? manual : []),
      ...(showLevels ? srDrawings : []),
    ],
    [showFvg, showManual, showLevels, fvg.drawings, manual, srDrawings],
  );

  return (
    <div className={SHELL}>
      <header className="space-y-1">
        <h1 className="text-lg font-semibold">Chart drawing harness</h1>
        <p className="text-sm text-[var(--muted)]">
          Fixture bars, no API. Proves a <code>ChartDrawing</code> reaches the canvas.
        </p>
      </header>

      <div className="flex gap-2">
        <button type="button" className={BTN} onClick={() => setShowFvg((v) => !v)}>
          {showFvg ? 'Hide' : 'Show'} fair value gaps
        </button>
        <button type="button" className={BTN} onClick={() => setShowManual((v) => !v)}>
          {showManual ? 'Hide' : 'Show'} level + line
        </button>
        <button type="button" className={BTN} onClick={() => setShowLevels((v) => !v)}>
          {showLevels ? 'Hide' : 'Show'} support &amp; resistance
        </button>
        <button type="button" className={BTN} onClick={() => setTick((v) => v + 1)}>
          New price
        </button>
        <button type="button" className={BTN} onClick={() => void tryIndicators().then(setTried)}>
          Try every indicator
        </button>
      </div>

      <div className={CARD}>
        <ChartFrame
          candles={candles}
          drawings={drawings}
          liveLast={lastPrice === null || !tick ? undefined : lastPrice + tick}
          fitKey="harness|15m"
          registerAssistantControl
          height={460}
          intervalMinutes={15}
          symbol="BTCUSDT"
          showDrawingToolbar
          showIndicatorBar
          persistenceKey="dev-harness|BTCUSDT|15m"
          aria-label="Chart drawing harness"
        />
      </div>

      {tried.length > 0 && <ul data-testid="tried" className={`${CARD} text-sm`}>{tried.map((t) => <li key={t}>{t}</li>)}</ul>}

      <div className={`${CARD} space-y-2 text-sm`}>
        <p className="font-medium">Support &amp; resistance — @startova/indicators</p>
        {isRefusal(sr) ? (
          <p className="text-[var(--muted)]">Refused: {sr.reason}</p>
        ) : (
          <>
            <p className="text-[var(--muted)]">{summarizeIndicator(sr)}</p>
            <p className="text-[var(--muted)]">
              <strong>Tolerance ({sr.settings.tolerance.origin}):</strong> {sr.settings.tolerance.because}
            </p>
            <dl className="space-y-1 text-[var(--muted)]">
              {Object.entries(sr.readout).map(([k, v]) => (
                <div key={k}>
                  <dt className="inline font-medium capitalize">{k}: </dt>
                  <dd className="inline">{v}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        <ul className="list-disc pl-5 text-[var(--muted)]">
          {sr.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </div>

      <div className={`${CARD} space-y-2 text-sm`}>
        <p className="font-medium">
          {drawings.length} drawing{drawings.length === 1 ? '' : 's'} handed to the chart
        </p>
        <p className="text-[var(--muted)]">{fvg.summary}</p>
        <ul className="list-disc pl-5 text-[var(--muted)]">
          {fvg.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <pre className="overflow-x-auto rounded-lg bg-[var(--bg)] p-3 text-xs leading-relaxed">
          {JSON.stringify(drawings, null, 2)}
        </pre>
      </div>
    </div>
  );
}
