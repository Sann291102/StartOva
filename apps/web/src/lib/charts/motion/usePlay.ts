'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { NativeRenderer } from '@luxalgo/vela';
import { ASSISTANT_NAME } from '@/lib/assistant/identity';
import { readLocalPersonaName } from '@/lib/assistant/persona';
import type { ChartDrawing } from '@/lib/charts/drawings';
import { STARTOVA_DRAWINGS_LAYER_ID, type TaraPlay } from '@/lib/charts/vela/drawingsLayer';
import { STARTOVA_STAR_LAYER_ID } from '@/lib/charts/vela/starLayer';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { useTaraMotion } from './store';
import { stepAt, type Visit } from './timeline';

/** A chart that never paints must not leave her "working" for ever. */
const LONGEST_MS = 12_000;
const NONE: ChartDrawing[] = [];

/** Motion is wanted, and there is somebody to see it. */
export function motionWanted(): boolean {
  const { assistantMotion, assistantMode } = useWorkspaceStore.getState();
  return assistantMotion && assistantMode !== 'silent' && !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Puts the drawings on the chart, and lets Tara draw the new ones.
 *
 * The chart always has the complete list; a play only says how much of the new shapes
 * is uncovered. Only ids this chart has not shown before start one, so a new price
 * does not. The person wins: a press, a scroll or a key on the chart ends it at once.
 */
export function usePlay(rendererRef: RefObject<NativeRenderer | null>, boxRef: RefObject<HTMLElement | null>, drawings: ChartDrawing[] | undefined, seriesKey: string, ready: boolean): (visits: Visit[]) => boolean {
  const list = drawings ?? NONE;
  const shown = useRef<{ key: string; list: ChartDrawing[] } | null>(null);
  const play = useRef<TaraPlay | null>(null);
  const frame = useRef(0);

  const stop = useCallback((ended: 'end' | 'person') => {
    cancelAnimationFrame(frame.current);
    if (!play.current) return;
    play.current = null;
    rendererRef.current?.setNativeData(STARTOVA_DRAWINGS_LAYER_ID, shown.current?.list ?? NONE);
    rendererRef.current?.setNativeData(STARTOVA_STAR_LAYER_ID, null);
    if (boxRef.current) boxRef.current.dataset.tara = 'still';
    useTaraMotion.getState().set({ playing: false, ended });
  }, [rendererRef, boxRef]);

  /** Start her on these shapes. What is on the chart afterwards is `shown`, whatever happens. */
  const start = useCallback((entering: Visit[], leaving: ChartDrawing[]) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const mine: TaraPlay = { entering, leaving, t: 0, timeline: null, name: readLocalPersonaName() ?? ASSISTANT_NAME };
    play.current = mine;
    const motion = useTaraMotion.getState();
    if (entering.length) motion.set({ playing: true, step: 1, of: 1, ended: null });
    if (boxRef.current) {
      boxRef.current.dataset.tara = 'drawing';
      boxRef.current.dataset.taraPlays = String(Number(boxRef.current.dataset.taraPlays ?? 0) + 1);
    }
    // On a phone her panel takes the lower half, so the chart has to be in the upper one.
    if (entering.length && window.matchMedia('(max-width: 760px)').matches) boxRef.current?.scrollIntoView({ block: 'start' });
    const paint = () => renderer.setNativeData(STARTOVA_DRAWINGS_LAYER_ID, { drawings: shown.current?.list ?? NONE, play: mine });
    let began = 0;
    const tick = (now: number) => {
      if (play.current !== mine) return;
      began ||= now;
      mine.t = now - began;
      if (mine.t > (mine.timeline?.end ?? LONGEST_MS)) return stop('end');
      paint();
      renderer.setNativeData(STARTOVA_STAR_LAYER_ID, entering.length ? mine : null);
      if (mine.timeline && entering.length) {
        const at = stepAt(mine.timeline, mine.t), was = useTaraMotion.getState();
        // Her words wait for the picture, not for the star to leave.
        const playing = mine.t < mine.timeline.done;
        if (at.step !== was.step || at.of !== was.of || playing !== was.playing) motion.set({ ...at, playing });
      }
      frame.current = requestAnimationFrame(tick);
    };
    // Covered from the first frame: the finished picture must not flash before she starts.
    paint();
    frame.current = requestAnimationFrame(tick);
  }, [rendererRef, boxRef, stop]);

  useLayoutEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || !ready) return;
    const before = shown.current;
    shown.current = { key: seriesKey, list };
    if (before?.list === list && before.key === seriesKey) return;
    stop('end');
    renderer.setNativeData(STARTOVA_DRAWINGS_LAYER_ID, list);
    // The first list of a chart, and that of another market, was drawn before.
    if (!before || before.key !== seriesKey || !motionWanted()) return;

    const had = new Set(before.list.map((d) => d.id)), has = new Set(list.map((d) => d.id));
    const entering = list.filter((d) => !had.has(d.id)), leaving = before.list.filter((d) => !has.has(d.id));
    if (!entering.length && !leaving.length) return;
    start(entering, leaving);
  }, [list, seriesKey, ready, rendererRef, start, stop]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || !ready) return;
    const take = () => { if (play.current) stop('person'); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') take(); };
    const hide = () => { if (document.hidden && play.current) stop('end'); };
    const on = { capture: true, passive: true } as const;
    box.addEventListener('pointerdown', take, on);
    box.addEventListener('wheel', take, on);
    box.addEventListener('keydown', take, on);
    window.addEventListener('keydown', escape);
    document.addEventListener('visibilitychange', hide);
    return () => {
      box.removeEventListener('pointerdown', take, on);
      box.removeEventListener('wheel', take, on);
      box.removeEventListener('keydown', take, on);
      window.removeEventListener('keydown', escape);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [boxRef, ready, stop]);

  useEffect(() => () => stop('end'), [stop]);

  /** Follow something that is on the chart already. False when no star is wanted. */
  return useCallback((visits) => {
    if (!visits.length || !motionWanted()) return false;
    stop('end');
    start(visits, []);
    return true;
  }, [start, stop]);
}
