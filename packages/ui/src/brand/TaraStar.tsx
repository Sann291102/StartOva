import { useId } from 'react';

export type TaraFace = 'smile' | 'no' | 'listen' | 'speak' | 'off';

/** Her shape and colours, also for places that paint her on a canvas (viewBox 0 0 64 64). */
export const TARA_INK = '#141a3a';
export const TARA_BODY =
  'M32 2.5c2.6 0 4.1 2.2 5.9 5C43.2 16.2 47.8 20.8 56.5 26.1c2.8 1.8 5 3.3 5 5.9s-2.2 4.1-5 5.9C47.8 43.2 43.2 47.8 37.9 56.5c-1.8 2.8-3.3 5-5.9 5s-4.1-2.2-5.9-5C20.8 47.8 16.2 43.2 7.5 37.9 4.7 36.1 2.5 34.6 2.5 32s2.2-4.1 5-5.9C16.2 20.8 20.8 16.2 26.1 7.5c1.8-2.8 3.3-5 5.9-5z';
export const TARA_COLORS = ['#8fdcff', '#74a2fb', '#8d4bf2'];
const GREY = ['#c3ccdd', '#a4aec4', '#8890a8'];

const FACES: Record<TaraFace, { mouth?: string; brows: string[]; hands: Array<[number, number]> }> = {
  smile: { mouth: 'M26.5 40q5.5 5.2 11 0', brows: ['M21.5 23.4q3.2-2 6.2-.6', 'M36.3 22.8q3-1.4 6.2.6'], hands: [[7, 47], [57.5, 18]] },
  no: { mouth: 'M28 42h8', brows: ['M21.5 22.8h6', 'M36.5 22.8h6'], hands: [[21, 50.5], [58, 45]] },
  listen: { mouth: 'M30 41.5a2 2.2 0 1 0 4 0a2 2.2 0 1 0-4 0', brows: ['M21.5 21q3.2-2.6 6.2-1.2', 'M36.3 19.8q3-1.4 6.2 1.2'], hands: [[7, 47], [56.5, 23]] },
  speak: { brows: ['M21.5 22.6q3.2-2.4 6.2-1', 'M36.3 21.6q3-1.4 6.2 1'], hands: [[7, 45], [58, 44]] },
  off: { mouth: 'M29 42.5h6', brows: [], hands: [] },
};

/**
 * Tara, the star of the launch video. Below 24px only the star and the eyes are
 * drawn. She blinks now and then (`.tara-eyes` in tokens.css), and stays still
 * for people who ask for less motion.
 */
export function TaraStar({ size = 24, face = 'smile', title, className }: { size?: number; face?: TaraFace; title?: string; className?: string }) {
  const id = useId();
  const small = size < 24;
  const off = face === 'off';
  const { mouth, brows, hands } = FACES[face];
  const line = { fill: 'none', stroke: TARA_INK, strokeLinecap: 'round' } as const;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} data-face={face} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} style={{ flex: 'none', overflow: 'visible' }}>
      <defs>
        <linearGradient id={id} x1=".6" y1="0" x2=".4" y2="1">
          {(off ? GREY : TARA_COLORS).map((c, i) => <stop key={c} offset={i / 2} stopColor={c} />)}
        </linearGradient>
      </defs>
      <path d={TARA_BODY} fill={`url(#${id})`} />
      {!small && <path d="M29.5 9.5C25.5 16 20 21.5 13.5 25.8" fill="none" stroke="#fff" strokeOpacity={0.5} strokeWidth={2.6} strokeLinecap="round" />}
      <g className={off ? undefined : 'tara-eyes'}>
        {(small ? [24, 40] : [25, 39]).map((x) =>
          off ? (
            <path key={x} d={`M${x - 3.6} 32.5q3.6 2.6 7.2 0`} {...line} strokeWidth={2} />
          ) : (
            <g key={x}>
              <ellipse cx={x} cy={31} rx={small ? 4.6 : 3.5} ry={small ? 7 : 5.3} fill={TARA_INK} />
              <circle cx={x + 1.1} cy={small ? 28 : 28.7} r={small ? 1.9 : 1.4} fill="#fff" />
            </g>
          ),
        )}
      </g>
      {!small && (
        <>
          {brows.map((d) => <path key={d} d={d} {...line} strokeWidth={1.7} />)}
          {!off && [18.7, 45.3].map((x) => <ellipse key={x} cx={x} cy={38} rx={2.9} ry={1.7} fill="#ff8fc0" fillOpacity={0.8} />)}
          {mouth ? (
            <path d={mouth} {...line} strokeWidth={2} />
          ) : (
            <>
              <path d="M26.5 39h11c0 4-2.3 6.6-5.5 6.6S26.5 43 26.5 39z" fill={TARA_INK} />
              <path d="M29 44.2q3-2.4 6 0q-3 2.3-6 0z" fill="#ff7fa8" />
            </>
          )}
          {hands.map(([x, y], i) => <circle key={x} cx={x} cy={y} r={4.6} fill={i ? '#8ccdfd' : '#a57bf8'} />)}
        </>
      )}
    </svg>
  );
}
