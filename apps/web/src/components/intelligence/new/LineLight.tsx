'use client';

import { useEffect, useId, useRef, useState } from 'react';

const RUN_MS = 2_400;

/**
 * A small light that runs once along the lit line and into the bar for every new price
 * (`arrivals` rises). A price that comes while it runs lets it run once more, so that in a
 * busy market it flows. With less motion asked for, the end of the line glows instead.
 */
export function LineLight({ path, end, colour, arrivals }: { path: string; end: { x: number; y: number }; colour: string; arrivals: number }) {
  const id = useId();
  const [run, setRun] = useState(0);
  const [on, setOn] = useState(false);
  const [calm, setCalm] = useState(false);
  const seen = useRef(arrivals);
  const line = useRef<SVGPathElement>(null);
  const light = useRef<SVGGElement>(null);

  useEffect(() => {
    if (on || arrivals === seen.current) return;
    seen.current = arrivals;
    setCalm(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    setOn(true);
    setRun((n) => n + 1);
  }, [arrivals, on]);
  useEffect(() => {
    if (!run) return undefined;
    if (calm) {
      const t = setTimeout(() => setOn(false), RUN_MS);
      return () => clearTimeout(t);
    }
    const began = performance.now();
    let frame = 0;
    const step = () => {
      const part = Math.min(1, (performance.now() - began) / RUN_MS);
      // Read anew each time: the end of the line may move while the light is on it.
      const at = line.current?.getPointAtLength(line.current.getTotalLength() * part);
      if (at) light.current?.setAttribute('transform', `translate(${at.x.toFixed(1)} ${at.y.toFixed(1)})`);
      if (part < 1) frame = requestAnimationFrame(step); else setOn(false);
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [run, calm]);

  if (!on) return null;
  return (
    <g data-testid="stage-light" data-run={run} data-still={calm || undefined} pointerEvents="none">
      <defs><radialGradient id={id}><stop offset="0" stopColor={colour} stopOpacity=".95" /><stop offset=".35" stopColor={colour} stopOpacity=".45" /><stop offset="1" stopColor={colour} stopOpacity="0" /></radialGradient></defs>
      {!calm && <path ref={line} d={path} fill="none" stroke="none" />}
      {/* Its place while it runs is set above, not here: a new picture must not send it back. */}
      <g ref={light} key={run} transform={calm ? `translate(${end.x} ${end.y})` : undefined}>
        <circle r="13" fill={`url(#${id})`} /><circle r="3.4" fill="var(--bg)" stroke={colour} strokeWidth="1.8" />
      </g>
    </g>
  );
}
