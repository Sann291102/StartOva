/** The last 30 closes as a small line. It shows a shape; the figures stand beside it. */
export function DayLine({ closes, name, width = 110 }: { closes: readonly number[] | undefined; name: string; width?: number }) {
  if (!closes || closes.length < 2) return <span className="text-muted">–</span>;
  const [low, high] = [Math.min(...closes), Math.max(...closes)];
  const points = closes.map((c, i) => `${((i / (closes.length - 1)) * width).toFixed(1)},${(17 - ((c - low) / (high - low || 1)) * 14).toFixed(1)}`).join(' ');
  return (
    <svg width={width} height={20} viewBox={`0 0 ${width} 20`} role="img" aria-label={`${name}, the last ${closes.length} closes`} className="inline-block align-middle">
      <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
