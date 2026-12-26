'use client';

import { dotColours } from '@/lib/intelligence/stage/flow';
import type { AppearancePreferences } from '@/lib/settings/preferences';

/** Two made-up lines, one green and one red. Not market data. */
const LINES = [
  { up: true, d: 'M4 40L30 30L54 33L82 18L108 22L136 10', dots: [[30, 30], [82, 18], [122, 16]] },
  { up: false, d: 'M4 40L30 48L54 45L82 60L108 57L136 70', dots: [[30, 48], [82, 60], [122, 63.5]] },
] as const;

/** The dots of the Intelligence stage in the chosen colours, on the light ground of the stage. */
export function DotPreview({ looks }: { looks: AppearancePreferences }) {
  const colours = dotColours(looks);
  return (
    <div className="stage w-full max-w-[240px] rounded-control border border-border">
      <svg viewBox="0 0 140 80" role="img" aria-label={colours ? 'Preview of the dots on a green and a red line' : 'Preview of a green and a red line without dots'} className="block w-full">
        <path d="M4 40H136" stroke="var(--text)" strokeWidth=".8" />
        {LINES.map(({ up, d, dots }) => {
          const chosen = colours?.[up ? 0 : 1];
          const fill = chosen?.startsWith('--') ? `var(${chosen})` : chosen;
          return (
            <g key={d}>
              <path d={d} fill="none" stroke={up ? 'var(--green)' : 'var(--red)'} strokeWidth="1" opacity=".5" />
              {fill && dots.map(([x, y]) => <g key={x} fill={fill}><circle cx={x} cy={y} r="6" opacity=".2" /><circle cx={x} cy={y} r="3.8" opacity=".3" /><circle cx={x} cy={y} r="2.2" /><circle cx={x} cy={y} r=".7" fill="white" opacity=".85" /></g>)}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
