import { NAV_ALIASES } from '@/components/shell/nav-config';
import { libraryIndicator } from '@/lib/charts/vela/chartControl';
import type { AssistantAction } from './types';

/**
 * Did the action actually happen?
 *
 * ── WHY THIS DID NOT EXIST, AND WHY THAT WAS THE PROBLEM ───────────────────
 *
 * `runPlan` marked a step `done` when `executeAction` did not throw. Nothing in
 * `executeAction` throws: `router.push` returns before the route changes,
 * `restorePanel` flips a store flag whether or not anything renders it, and the
 * trace line "✓ Opened /trade" was written from the plan, before execution, as
 * a restatement of intent.
 *
 * That produced the failure the repo has hit twice and documented both times.
 * `showPanel: 'discipline'` — not a panel that exists — reported "✓ Open the
 * Discipline panel" while nothing on screen changed. `?view=optionChain` moved
 * the URL while the mounted panel kept its own state, so the assistant
 * truthfully reported "Option Chain is open", was told it was wrong, and said
 * it again, because from its side the navigation HAD succeeded.
 *
 * An agent that cannot observe its own effects cannot be trusted about them,
 * and no amount of prompt work fixes that — the claim is made by code, not by a
 * model. So every effectful action gets a post-condition that is read back off
 * real state.
 *
 * ── PURE ON PURPOSE ────────────────────────────────────────────────────────
 *
 * This module takes a snapshot and returns a verdict. It reads no store, no
 * router and no DOM, so every post-condition is unit-testable without a browser
 * — which matters, because a verifier that is itself wrong is worse than none:
 * it launders an unchecked claim into a checked-looking one.
 */

/** What the workspace looks like right now. Assembled by the caller. */
export interface WorkspaceSnapshot {
  /** `window.location.pathname` — no query string. */
  route: string | null;
  selectedSymbol: string | null;
  chartTimeframe: string | null;
  theme: string | null;
  /** Panels currently open on the workspace. */
  visiblePanels: readonly string[];
  /** Drawing tags currently present on the chart. */
  drawingTags: readonly string[];
  /**
   * The instance keys currently on the chart ("support-resistance@0.25atr").
   * Separate from tags because one tag holds many independent instances.
   */
  drawingSources: readonly string[];
  /**
   * Is a chart on screen RIGHT NOW — not "was one ever opened".
   *
   * Read from the published series, which a chart now clears when it
   * unmounts. Before that it was a record of the last chart ever mounted, so
   * this could not have been asked honestly: the only post-condition
   * available was the route, which says nothing about whether any bars
   * arrived on it.
   */
  chartOnScreen: boolean;
  /** The active chart's `seriesKey` (from `chartContext`), or null. */
  chartSeriesKey: string | null;
  /** True only when the active chart renders StartOva drawings on its bars. */
  chartDrawable: boolean;
  /** The `seriesKey` the stored `chartDrawings` belong to, or null. */
  drawingsSeriesKey: string | null;
  /** The `seriesKey` of the mounted Vela controller, or null. */
  velaControllerSeriesKey: string | null;
  /** Studies and indicators that had nothing to draw when they ran last; the answer said why. */
  /** The library's drawings on the chart, by tool, and the tool in the person's hand. */
  toolsOn?: string[];
  armedTool?: string | null;
  nothingFor?: readonly string[];
  /** Active native Vela indicator types reported by the mounted chart. */
  velaIndicators: readonly string[];
}

export interface Verification {
  ok: boolean;
  /** Written into the trace. Says what was OBSERVED, not what was requested. */
  detail: string;
}

/**
 * Strip the query, the fragment and any trailing slash, the way both
 * validators already do.
 *
 * The fragment matters from 2026-12-10, when `/reports` was removed and its
 * alias became `/settings/privacy#data-export` — the first destination with
 * one. `window.location.pathname` never carries a fragment, so comparing it
 * against an un-stripped href would report a navigation that worked perfectly
 * as "Asked for /settings/privacy#data-export, still on /settings/privacy":
 * precisely the laundered-false-claim failure this module exists to prevent,
 * pointed the other way.
 */
function pathOf(href: string): string {
  return href.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
}

/**
 * Where a route actually lands.
 *
 * `/crypto` and `/forex` redirect onto the Markets workspace, and `/home` and
 * `/alerts` onto their real routes. Verifying against the requested path would
 * fail every one of those — reporting a correct navigation as broken, which is
 * the same class of lie as the one this module exists to stop, pointed the
 * other way.
 */
function destinationOf(href: string): string {
  const path = pathOf(href);
  const alias = NAV_ALIASES[path];
  return alias ? pathOf(alias) : path;
}

/**
 * Check one action against observed state.
 *
 * Returns `null` when there is nothing observable to check — a quote lookup
 * lands as its own transcript turn carrying its own provenance, and an overlay
 * the user may have already dismissed is not a failure. Silence is the honest
 * answer there; inventing a post-condition for it would be theatre.
 */
export function verifyAction(action: AssistantAction, snap: WorkspaceSnapshot): Verification | null {
  switch (action.type) {
    case 'navigate': {
      const want = destinationOf(action.href);
      if (snap.route === null) return null;
      const got = pathOf(snap.route);
      return got === want
        ? { ok: true, detail: `On ${got}` }
        : { ok: false, detail: `Asked for ${want}, still on ${got}` };
    }

    case 'selectSymbol':
      return snap.selectedSymbol === action.symbol
        ? { ok: true, detail: `Instrument is ${action.symbol}` }
        : {
            ok: false,
            detail: `Asked for ${action.symbol}, chart is on ${snap.selectedSymbol ?? 'nothing'}`,
          };

    case 'chartTimeframe':
      return snap.chartTimeframe === action.timeframe
        ? { ok: true, detail: `Chart is on ${action.timeframe}` }
        : {
            ok: false,
            detail: `Asked for ${action.timeframe}, chart is on ${snap.chartTimeframe ?? 'nothing'}`,
          };

    case 'setTheme':
      return snap.theme === action.theme
        ? { ok: true, detail: `Theme is ${action.theme}` }
        : { ok: false, detail: `Theme is still ${snap.theme ?? 'unchanged'}` };

    case 'showPanel':
      return snap.visiblePanels.includes(action.panel)
        ? { ok: true, detail: `${action.panel} panel is open` }
        : {
            ok: false,
            // The `showPanel: 'discipline'` case, caught rather than reported
            // as a success: the flag was set, nothing renders that panel here.
            detail: `${action.panel} did not open — this workspace doesn't render it`,
          };

    case 'hidePanel':
      return snap.visiblePanels.includes(action.panel)
        ? { ok: false, detail: `${action.panel} panel is still open` }
        : { ok: true, detail: `${action.panel} panel is closed` };

    case 'chartFocus':
      // A no-op when a chart was already there, so "ok" means the same thing
      // down both branches: there is a chart to draw on. Straight after a
      // navigate that has not finished mounting one this reports a failure,
      // which is not a false alarm — the drawing step behind it did nothing
      // either, and the trace should say so rather than imply it worked.
      return snap.chartOnScreen
        ? { ok: true, detail: 'a chart is on screen' }
        : { ok: false, detail: 'no chart is on screen yet' };

    case 'chartIndicator':
      if (!snap.chartOnScreen || !snap.chartDrawable) {
        return {
          ok: false,
          detail: 'the chart on screen cannot be drawn on',
        };
      }
      if (!snap.chartSeriesKey || snap.drawingsSeriesKey !== snap.chartSeriesKey) {
        return {
          ok: false,
          detail: `${action.indicator} did not land on the active chart`,
        };
      }
      if (snap.nothingFor?.includes(action.indicator)) return { ok: true, detail: 'looked, nothing to draw' };
      // Checked by SOURCE and by exact match. Several indicators share the
      // 'indicator' tag, so a tag check would report success because some
      // OTHER indicator is on the chart; a prefix match would report success
      // because an older run of this one is, even though this run refused
      // and cleared it.
      return snap.drawingSources.includes(action.indicator)
        ? { ok: true, detail: `${action.indicator} is on the chart` }
        : {
            ok: false,
            detail: `${action.indicator} drew nothing`,
          };

    case 'chartStudy': {
      // Nothing to draw is a finished step: the answer beside it says why.
      if (snap.nothingFor?.includes(action.study)) return { ok: true, detail: 'nothing drawn, see the answer' };
      if (!snap.chartOnScreen || !snap.chartDrawable) return { ok: false, detail: 'the chart on screen cannot be drawn on' };
      const there = snap.chartSeriesKey !== null && snap.drawingsSeriesKey === snap.chartSeriesKey && snap.drawingSources.includes(action.study);
      return there ? { ok: true, detail: 'it is on the chart' } : { ok: false, detail: 'it did not land on the active chart' };
    }

    case 'taraDrawings':
      if (action.op !== 'clear') return null;
      return snap.drawingTags.some((t) => t !== 'user')
        ? { ok: false, detail: 'some of my drawings are still on the chart' }
        : { ok: true, detail: 'my drawings are gone' };

    case 'chartDetect':
      if (!snap.chartOnScreen || !snap.chartDrawable) {
        return {
          ok: false,
          detail: 'the chart on screen cannot be drawn on',
        };
      }
      if (!snap.chartSeriesKey || snap.drawingsSeriesKey !== snap.chartSeriesKey) {
        return {
          ok: false,
          detail: `${action.detector} zones did not land on the active chart`,
        };
      }
      if (snap.nothingFor?.includes(action.detector)) return { ok: true, detail: 'nothing to draw, see the answer' };
      return snap.drawingTags.includes(action.detector)
        ? { ok: true, detail: `${action.detector} zones are on the chart` }
        : {
            ok: false,
            // Distinguished from "found none" by the caller, which knows the
            // detector's own count. A detector that ran and found nothing is
            // not a failed action.
            detail: `Nothing was drawn for ${action.detector}`,
          };

    case 'chartClearDrawings':
      return snap.drawingTags.includes(action.tag)
        ? { ok: false, detail: `${action.tag} drawings are still on the chart` }
        : { ok: true, detail: `${action.tag} drawings are cleared` };

    case 'chartFind':
      return null;
    case 'chartTool':
      if (action.op !== 'draw') return null;
      if (!snap.velaControllerSeriesKey) return { ok: false, detail: 'no interactive chart is mounted' };
      if (snap.nothingFor?.includes(action.tool)) return { ok: true, detail: 'nothing to draw, see the answer' };
      if (snap.armedTool === action.tool) return { ok: true, detail: 'the tool is ready, click on the chart' };
      return snap.toolsOn?.includes(action.tool) ? { ok: true, detail: 'it is on the chart' } : { ok: false, detail: 'it is not on the chart' };

    case 'velaIndicator': {
      if (!snap.velaControllerSeriesKey) {
        return { ok: false, detail: 'no interactive chart is mounted' };
      }
      if (snap.chartSeriesKey && snap.velaControllerSeriesKey !== snap.chartSeriesKey) {
        return { ok: false, detail: 'active chart controller does not match the chart on screen' };
      }
      const present = snap.velaIndicators.includes(libraryIndicator(action.indicator).type);
      if (action.op === 'add') {
        if (snap.nothingFor?.includes(action.indicator)) return { ok: true, detail: 'not added, see the answer' };
        return present
          ? { ok: true, detail: `${action.indicator} is active on the chart` }
          : { ok: false, detail: `${action.indicator} is not on the chart` };
      }
      return present
        ? { ok: false, detail: `${action.indicator} is still on the chart` }
        : { ok: true, detail: `${action.indicator} removed from the chart` };
    }

    // Nothing observable, or observable only as its own turn.
    case 'quote':
    case 'marketFlow':
    // Read-only: its result is its own turn, carrying the measurements and
    // their provenance. There is no workspace post-condition to read back.
    case 'analyzeMarket':
    case 'openOverlay':
    case 'toggleSidebar':
    case 'newWorkspaceTab':
    case 'applyLayout':
      return null;
  }
}

/**
 * Fold verifications into trace lines.
 *
 * The mark is now earned: `✓` means a post-condition was read back and held,
 * `✕` means it did not, and `·` means the step ran with nothing observable to
 * check. Previously every line was `✓` as long as no exception was thrown,
 * which made the tick meaningless — and a meaningless tick is worse than none,
 * because the user reasonably reads it as evidence.
 */
export function traceLine(
  describe: string,
  status: 'done' | 'failed',
  verification: Verification | null,
  error?: string,
): string {
  if (status === 'failed') return `✕ ${describe}${error ? ` — ${error}` : ''}`;
  if (!verification) return `· ${describe}`;
  return verification.ok
    ? `✓ ${describe} — ${verification.detail}`
    : `✕ ${describe} — ${verification.detail}`;
}
