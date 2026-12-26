'use client';

import { useEffect, useMemo, useRef } from 'react';
import type { StageDay } from '@/lib/intelligence/stage/day';
import type { Frame, Scale, Slot } from '@/lib/intelligence/stage/draw';
import { dotAt, dotsOn, gapOf, waysOf, type Dot } from '@/lib/intelligence/stage/flow';

/** About thirty pictures a second: smooth for a dot, and half the work of sixty. */
const FRAME_MS = 32;
/** The dot and how far its light reaches, in units of the picture. */
const CORE = 2.6;
const GLOW = 10;

/** One dot with its light, drawn once in each colour and then only copied: hundreds of fresh glows a frame would be slow. */
function lamp(colour: string, scale: number): HTMLCanvasElement {
  const el = document.createElement('canvas');
  const r = GLOW * scale;
  el.width = el.height = Math.ceil(r * 2);
  const pen = el.getContext('2d')!;
  const disc = (size: number, fill: string | CanvasGradient, alpha: number) => {
    pen.globalAlpha = alpha;
    pen.fillStyle = fill;
    pen.beginPath();
    pen.arc(r, r, size * scale, 0, 2 * Math.PI);
    pen.fill();
  };
  const light = (size: number, from: string, alpha: number) => {
    const fade = pen.createRadialGradient(r, r, 0, r, r, size * scale);
    fade.addColorStop(0, from);
    fade.addColorStop(1, 'transparent');
    disc(size, fade, alpha);
  };
  // The light around the dot: a mask, bright near it and faint far from it, then filled with the colour.
  light(GLOW, 'black', 0.42);
  light(GLOW * 0.62, 'black', 0.65);
  pen.globalCompositeOperation = 'source-in';
  pen.fillStyle = colour;
  pen.fillRect(0, 0, el.width, el.height);
  pen.globalCompositeOperation = 'source-over';
  disc(CORE, colour, 1);
  // Its bright middle, which also shows it on the bar of the same colour.
  light(CORE * 0.95, 'white', 0.55);
  return el;
}

interface Props {
  frame: Frame;
  day: StageDay;
  /** The moment on the screen. */
  k: number;
  scale: Scale;
  /** The stocks that have a panel, and where it is: their dots go on into it. */
  panels: ReadonlyMap<string, Slot>;
  lit: string | null;
  /** The stocks the picture is about now; the rest step back, or are gone when a filter took them out. */
  set: ReadonlySet<string> | null;
  filtered: boolean;
  /** The rising and the falling colour, as a value or as the name of one of the stage. */
  colours: readonly [string, string];
}

/**
 * The dots that travel on every line to its stock (see `flow.ts` for what they say). One
 * layer over the picture, because hundreds of moving parts of the picture itself would make
 * a phone stutter. With less motion asked for they stand at the end of their lines.
 */
export function TravelDots({ frame: f, day, k, scale, panels, lit, set, filtered, colours }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ways = useMemo(() => waysOf(day, k, scale, f, panels), [day, k, scale, f, panels]);
  const shown = useMemo(() => (filtered && set ? ways.filter((w) => set.has(w.symbol)) : ways), [ways, filtered, set]);
  const now = useRef({ shown, lit, set, colours });
  now.current = { shown, lit, set, colours };
  const draw = useRef<() => void>(() => undefined);

  useEffect(() => {
    const el = canvas.current;
    const pen = el?.getContext('2d');
    if (!el || !pen) return undefined;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    const gap = gapOf(f);
    // As many lines on a phone, on a fifth of the room.
    const size = f.w < 500 ? 0.8 : 1;
    const lamps = new Map<string, HTMLCanvasElement>();
    let request = 0;
    let drawn = 0;
    let seen = true;

    const paint = (t: number) => {
      const { shown: all, lit: one, set: some, colours: pair } = now.current;
      const by = el.width / f.w;
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, el.width, el.height);
      if (!by) return;
      pen.setTransform(by, 0, 0, by, 0, 0);
      const style = getComputedStyle(el);
      const [up, down] = pair.map((c) => {
        const colour = c.startsWith('--') ? style.getPropertyValue(c).trim() : c;
        let l = lamps.get(colour);
        if (!l) lamps.set(colour, (l = lamp(colour, by)));
        return l;
      }) as [HTMLCanvasElement, HTMLCanvasElement];
      const put = (d: Dot, strength: number, of: number) => {
        pen.globalAlpha = d.light * strength;
        pen.drawImage(d.up ? up : down, d.x - GLOW * of, d.y - GLOW * of, GLOW * 2 * of, GLOW * 2 * of);
      };
      for (const w of all) {
        const on = w.symbol === one;
        // As the lines do: beside a lit line, or beside the stocks a step is about, the others step back.
        const strength = on ? 1 : one !== null || (some && !some.has(w.symbol)) ? 0.16 : 1;
        for (const d of calm.matches ? [{ ...dotAt(w, w.end), light: 1 }] : dotsOn(w, t, gap)) put(d, strength, (on ? 1.5 : 1) * size);
      }
      pen.globalAlpha = 1;
    };
    const step = (t: number) => {
      request = 0;
      // Asked for less motion while the dots were on their way: once more, now standing. No event says so to who asks every frame.
      if (calm.matches || t - drawn >= FRAME_MS) { drawn = t; paint(t); }
      if (seen && !calm.matches) request = requestAnimationFrame(step);
    };
    /** Goes on, or draws once more where nothing moves. */
    const wake = () => { drawn = 0; if (!request) request = requestAnimationFrame(step); };
    draw.current = wake;

    const fit = new ResizeObserver(() => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      el.width = Math.round(el.clientWidth * ratio);
      el.height = Math.round(el.clientHeight * ratio);
      lamps.clear();
      wake();
    });
    fit.observe(el);
    // A picture that is scrolled away costs nothing.
    const view = new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; if (seen) wake(); });
    view.observe(el);
    calm.addEventListener('change', wake);
    return () => { cancelAnimationFrame(request); fit.disconnect(); view.disconnect(); calm.removeEventListener('change', wake); draw.current = () => undefined; };
  }, [f]);

  useEffect(() => { draw.current(); });

  return <canvas ref={canvas} aria-hidden="true" data-testid="stage-dots" data-lines={shown.length} className="pointer-events-none absolute inset-x-0 top-0 w-full" style={{ aspectRatio: `${f.w} / ${f.h}` }} />;
}
