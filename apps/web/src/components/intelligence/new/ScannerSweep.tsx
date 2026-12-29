'use client';

import { useId } from 'react';
import { DESK } from '@/lib/intelligence/stage/draw';

/**
 * A non-interactive scanner beam that sweeps continuously left-to-right across
 * the desktop Stage (intraday lines -> sector bar -> connectors -> tiles ->
 * leader cards). Runs purely on CSS transform and hides under reduced motion.
 */
export function ScannerSweep({ enabled, zeroY }: { enabled: boolean; zeroY: number }) {
  const id = useId();
  if (!enabled) return null;
  const top = DESK.top - 10;
  const bottom = DESK.stripY + DESK.stripH + 14;
  const height = bottom - top;
  const reticleY = Math.max(top + 12, Math.min(bottom - 12, zeroY));
  return (
    <svg
      viewBox={`0 0 ${DESK.w} ${DESK.h}`}
      className="pointer-events-none absolute inset-x-0 top-0 w-full overflow-visible"
      aria-hidden="true"
      data-testid="stage-scanner"
    >
      <defs>
        <linearGradient id={`${id}-tail`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0" />
          <stop offset="62%" stopColor="var(--accent)" stopOpacity="0.12" />
          <stop offset="94%" stopColor="var(--accent)" stopOpacity="0.34" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id={`${id}-core`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
          <stop offset="14%" stopColor="var(--accent)" stopOpacity="1" />
          <stop offset="50%" stopColor="var(--accent)" stopOpacity="0.95" />
          <stop offset="86%" stopColor="var(--accent)" stopOpacity="1" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.22" />
        </linearGradient>
      </defs>
      <g className="stage-scanner-beam">
        <rect x="-112" y={top} width="112" height={height} fill={`url(#${id}-tail)`} />
        <line x1="0" y1={top} x2="0" y2={bottom} stroke="var(--accent)" strokeWidth="6" opacity="0.28" />
        <line x1="0" y1={top} x2="0" y2={bottom} stroke={`url(#${id}-core)`} strokeWidth="2.4" />
        <rect x="-31" y={top - 22} width="62" height="18" rx="9" fill="var(--accent)" />
        <text x="0" y={top - 9.5} textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--bg)" letterSpacing="0.4">
          SCAN →
        </text>
        <polygon
          points={`0,${reticleY - 6} 5,${reticleY} 0,${reticleY + 6} -5,${reticleY}`}
          fill="var(--bg)"
          stroke="var(--accent)"
          strokeWidth="1.6"
        />
      </g>
    </svg>
  );
}
