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
  const motion = useRef<SVGAnimationElement>(null);

  useEffect(() => {
    if (on || arrivals === seen.current) return;
    seen.current = arrivals;
    setCalm(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    setOn(true);
    setRun((n) => n + 1);
  }, [arrivals, on]);
  useEffect(() => {
    if (!run) return undefined;
    motion.current?.beginElement();
    const t = setTimeout(() => setOn(false), RUN_MS);
    return () => clearTimeout(t);
  }, [run]);

  if (!on) return null;
  return (
    <g data-testid="stage-light" data-run={run} pointerEvents="none">
      <defs><radialGradient id={id}><stop offset="0" stopColor={colour} stopOpacity=".95" /><stop offset=".35" stopColor={colour} stopOpacity=".45" /><stop offset="1" stopColor={colour} stopOpacity="0" /></radialGradient></defs>
      <g transform={calm ? `translate(${end.x} ${end.y})` : undefined}>
        <circle r="13" fill={`url(#${id})`} /><circle r="3.4" fill="var(--bg)" stroke={colour} strokeWidth="1.8" />
        {!calm && <animateMotion key={run} ref={motion} path={path} dur={`${RUN_MS}ms`} begin="indefinite" fill="freeze" />}
      </g>
    </g>
  );
}
