import { useId } from 'react';
import { MARK, MARK_BOLD, WORDMARK } from './geometry';

/**
 * The StartOva logo, drawn from the same geometry as packages/ui/brand/*.svg.
 *
 * - `variant="horizontal"`: mark + wordmark on one line (sidebar, headers, footer)
 * - `variant="stacked"`:    mark above the wordmark (sign-in, splash)
 * - `variant="symbol"`:     the S-star mark alone (collapsed sidebar, avatars)
 *
 * `tone="auto"` follows the active theme through the `--brand-*` tokens in
 * styles/tokens.css, so the gradient keeps its contrast on Midnight and Paper.
 * `tone="white"` / `tone="dark"` are the one-colour versions.
 *
 * Gradient ids come from useId() so several logos on one page never share (and
 * accidentally restyle) each other's <linearGradient>.
 */
export type StartOvaLogoProps = {
  variant?: 'horizontal' | 'stacked' | 'symbol';
  tone?: 'auto' | 'white' | 'dark';
  /** Rendered height in px. Width follows the aspect ratio. */
  height?: number;
  /** Heavier mark for very small sizes (≤ 20 px). */
  bold?: boolean;
  className?: string;
  /** Accessible name; pass '' when the logo sits next to the same visible text. */
  title?: string;
};

const MARK_H = 46; // the mark's height when set beside the 34-unit cap height
const GAP = 11;

export function StartOvaLogo({
  variant = 'horizontal',
  tone = 'auto',
  height = 28,
  bold = false,
  className,
  title = 'StartOva',
}: StartOvaLogoProps) {
  const uid = useId().replace(/:/g, '');
  const markId = `som-${uid}`;
  const ovaId = `sow-${uid}`;
  const geo = bold ? MARK_BOLD : MARK;

  const mono = tone === 'white' ? '#FFFFFF' : tone === 'dark' ? '#0B0F1A' : null;
  const from = mono ?? 'var(--brand-from, #7C3AED)';
  const to = mono ?? 'var(--brand-to, #0284C7)';
  const ink = mono ?? 'var(--brand-ink, currentColor)';

  const defs = mono ? null : (
    <defs>
      <linearGradient id={markId} gradientUnits="userSpaceOnUse" x1="10" y1="56" x2="56" y2="6">
        <stop offset="0" style={{ stopColor: from }} />
        <stop offset="1" style={{ stopColor: to }} />
      </linearGradient>
      <linearGradient id={ovaId} gradientUnits="userSpaceOnUse" x1={WORDMARK.ovaX0} y1="0" x2={WORDMARK.width} y2="0">
        <stop offset="0" style={{ stopColor: from }} />
        <stop offset="1" style={{ stopColor: to }} />
      </linearGradient>
    </defs>
  );
  const markFill = mono ?? `url(#${markId})`;
  const ovaStroke = mono ?? `url(#${ovaId})`;

  const mark = (
    <>
      <path fill={markFill} d={geo.ribbon} />
      <path fill={markFill} d={geo.arrow} />
      <path fill={mono ?? from} style={mono ? undefined : { fill: from }} d={geo.star} />
    </>
  );
  const word = (
    <g fill="none" strokeWidth={WORDMARK.stroke} strokeLinecap="butt" strokeLinejoin="round">
      <path style={{ stroke: ink }} d={WORDMARK.start} />
      <path stroke={ovaStroke} d={WORDMARK.ova} />
    </g>
  );

  let viewBox: string;
  let body: React.ReactNode;
  if (variant === 'symbol') {
    viewBox = '0 0 64 64';
    body = mark;
  } else if (variant === 'stacked') {
    const w = WORDMARK.width + 4;
    viewBox = `0 -2 ${w} 118`;
    body = (
      <>
        <g transform={`translate(${(w - 64) / 2} 0)`}>{mark}</g>
        <g transform="translate(2 72)">{word}</g>
      </>
    );
  } else {
    const wx = MARK_H + GAP;
    viewBox = `-1 -1 ${wx + WORDMARK.width + 4} 48`;
    body = (
      <>
        <g transform={`scale(${MARK_H / 64})`}>{mark}</g>
        <g transform={`translate(${wx} 0)`}>{word}</g>
      </>
    );
  }

  const [, , vw, vh] = viewBox.split(' ').map(Number);
  const width = Math.round((height * vw) / vh);
  const labelled = title !== '';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={viewBox}
      width={width}
      height={height}
      className={className}
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? title : undefined}
      aria-hidden={labelled ? undefined : true}
      focusable="false"
    >
      {labelled ? <title>{title}</title> : null}
      {defs}
      {body}
    </svg>
  );
}
