'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { Button, SegmentedControl, cn } from '@startova/ui';
import { CANDLES, clockOf } from '@/lib/intelligence/motion/model';

/** Candles a second at 1×: the whole day in about 22 seconds. */
const PACE = 3.4;
/** About thirty pictures a second: smooth, and half the work of sixty. */
const FRAME_MS = 32;
const SPEEDS = ['1', '2', '4'] as const;
type Speed = (typeof SPEEDS)[number];

export interface Player {
  /** Closed candles the picture may show at most. */
  end: number;
  /** Closed candles it shows now. */
  k: number;
  /** It stands on the newest candle and goes on with the market. */
  newest: boolean;
  playing: boolean;
  speed: Speed;
  setSpeed: (s: Speed) => void;
  toggle: () => void;
  go: (k: number) => void;
  /** The moment between two candles while it plays, for a picture that glides. */
  time: RefObject<number>;
  /** Called for every picture while it plays. */
  onFrame: (draw: () => void) => () => void;
}

const LESS = '(prefers-reduced-motion: reduce)';
const lessMotion = () => window.matchMedia(LESS).matches;
const onLess = (changed: () => void) => { const mq = window.matchMedia(LESS); mq.addEventListener('change', changed); return () => mq.removeEventListener('change', changed); };

/**
 * Playing the day from 09:15 to now, only after a press. Until then the picture stands on the
 * newest candle and goes on with it. With less motion asked for, a press goes one candle on.
 */
export function usePlayer(end: number): Player {
  /** Null is the newest candle. */
  const [at, setAt] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>('1');
  const time = useRef(end);
  const draws = useRef(new Set<() => void>());
  const now = useRef({ end, speed });
  now.current = { end, speed };
  const k = at === null ? end : Math.min(at, end);
  if (!playing) time.current = k;

  useEffect(() => {
    if (!playing) return undefined;
    let request = 0;
    let before = performance.now();
    const step = (t: number) => {
      request = requestAnimationFrame(step);
      if (t - before < FRAME_MS) return;
      // A hidden page draws nothing; the day goes on from where it was.
      const next = time.current + Math.min(0.2, (t - before) / 1000) * PACE * Number(now.current.speed);
      before = t;
      if (next >= now.current.end) { time.current = now.current.end; setAt(null); setPlaying(false); return; }
      time.current = next;
      setAt(Math.floor(next));
      draws.current.forEach((draw) => draw());
    };
    request = requestAnimationFrame(step);
    return () => cancelAnimationFrame(request);
  }, [playing]);

  const toggle = useCallback(() => {
    if (playing) { setPlaying(false); return; }
    const last = now.current.end;
    if (lessMotion()) { setAt((a) => (a === null || a >= last ? 0 : a + 1 >= last ? null : a + 1)); return; }
    if (time.current >= last) time.current = 0;
    setAt(Math.floor(time.current));
    setPlaying(true);
  }, [playing]);
  const go = useCallback((to: number) => { setPlaying(false); setAt(to >= now.current.end ? null : Math.max(0, to)); }, []);
  const onFrame = useCallback((draw: () => void) => { draws.current.add(draw); return () => { draws.current.delete(draw); }; }, []);

  return useMemo(() => ({ end, k, newest: at === null, playing, speed, setSpeed, toggle, go, time, onFrame }), [end, k, at, playing, speed, toggle, go, onFrame]);
}

/** Play, the time of the day and the speed: the same line under every picture that has a day. */
export function PlayerBar({ player: p, phone, className }: { player: Player; phone: boolean; className?: string }) {
  const calm = useSyncExternalStore(onLess, lessMotion, () => false);
  const word = p.playing ? 'Pause' : calm ? (p.newest ? 'From the start' : 'Next candle') : p.newest ? 'Play the day' : 'Play';
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 py-3', className)} data-testid="motion-player" data-playing={p.playing} data-at={p.k}>
      <Button variant="primary" className="min-w-[116px] justify-center" onClick={p.toggle} disabled={p.end === 0} data-testid="motion-play">{word}</Button>
      <input
        type="range" min={0} max={CANDLES} step={1} value={p.k} disabled={p.end === 0}
        onChange={(e) => p.go(Number(e.target.value))}
        aria-label="Time of the day" aria-valuetext={clockOf(p.k)} data-testid="motion-time"
        className="h-8 min-w-[140px] flex-1 accent-accent max-[760px]:h-11"
      />
      <output className="min-w-[50px] text-right text-[17px] font-bold tabular-nums" data-testid="motion-clock">{clockOf(p.k)}</output>
      {!calm && <SegmentedControl label="Speed" value={p.speed} onChange={p.setSpeed} options={SPEEDS.map((s) => ({ value: s, label: `${s}×` }))} />}
      {!phone && !p.newest && !p.playing && <Button variant="ghost" onClick={() => p.go(CANDLES)}>Newest</Button>}
    </div>
  );
}
