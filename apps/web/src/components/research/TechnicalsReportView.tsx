import type { ReactNode } from 'react';
import { cn } from '@startova/ui';
import type { EvidenceItem, EvidenceKind, TechnicalsReport } from '@/lib/research/technicals';
import { EvidenceBadge, EvidenceLegend } from './EvidenceBadge';
import { DataUnavailable } from './DataUnavailable';

/**
 * Renders a server technicals report. Every number shows its evidence kind and,
 * one click away, how it was produced. No colour implies a direction and no
 * line says what to trade: the readings are the server's neutral sentences.
 *
 * Shared by Research (full) and the Trade screen's Technicals tab (compact).
 */

function formatValue(item: EvidenceItem): string {
  const v = item.value;
  if (v == null) return 'unavailable';
  switch (item.unit) {
    case 'price':
      return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case 'percent':
      return `${v.toFixed(1)}%`;
    case 'index':
      return v.toFixed(1);
    case 'ratio':
      return `${v.toFixed(2)}×`;
    case 'volume':
      return Math.round(v).toLocaleString('en-IN');
    case 'count':
      return String(Math.round(v));
  }
}

const price = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (iso: string | null) => (iso ? iso.slice(0, 10) : 'unknown date');

export function TechnicalsReportView({ report, compact = false }: { report: TechnicalsReport; compact?: boolean }) {
  if (report.status === 'unavailable') {
    return <DataUnavailable title="Technicals unavailable" reason={report.reason ?? 'The daily candles could not be read.'} />;
  }

  const kinds = new Set<EvidenceKind>(['verified', 'calculated', 'observation']);
  for (const item of [...report.verified, ...report.indicators, ...report.observations]) kinds.add(item.kind);
  if (report.supportResistance.kind === 'unavailable') kinds.add('unavailable');

  return (
    <div className="space-y-4" data-testid="technicals-report">
      <div className="space-y-2">
        <p className="text-[11px] text-faint">
          Source: <span className="font-semibold text-muted">{report.source}</span> · {report.bars} complete daily bars · last bar{' '}
          {date(report.asOf)}
          {report.formingBarExcluded && " · today's session is still open, so its bar is left out"}
        </p>
        <EvidenceLegend kinds={Array.from(kinds)} />
      </div>

      {!compact && report.series.length > 1 && (
        <div className="rounded-lg border border-border p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-faint">Last {report.series.length} daily closes</h3>
            <EvidenceBadge kind="verified" />
          </div>
          <CloseChart series={report.series} />
          {report.series.some((p) => p.v > 0) && <VolumeBars series={report.series.slice(-30)} />}
        </div>
      )}

      <div className={cn('grid gap-4', compact ? 'lg:grid-cols-2' : 'lg:grid-cols-2')}>
        <Group title="Market data">{report.verified.map((i) => <Row key={i.id} item={i} />)}</Group>
        <Group title="Historical observations">{report.observations.map((i) => <Row key={i.id} item={i} />)}</Group>
      </div>

      <Group title="Indicators">
        <div className="grid gap-x-6 lg:grid-cols-2">
          {report.indicators.map((i) => (
            <Row key={i.id} item={i} />
          ))}
        </div>
      </Group>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border p-3" data-testid="support-resistance">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-faint">Support and resistance</h3>
            <EvidenceBadge kind={report.supportResistance.kind} />
          </div>
          <p className="mt-1 text-[10.5px] leading-relaxed text-faint">{report.supportResistance.method}</p>
          {report.supportResistance.kind === 'unavailable' ? (
            <p className="mt-2 text-[11px] text-muted">{report.supportResistance.reason}</p>
          ) : report.supportResistance.levels.length === 0 ? (
            <p className="mt-2 text-[11px] text-muted">No price was turned at twice or more in this history.</p>
          ) : (
            <table className="mt-2 w-full text-[11px]">
              <thead className="text-faint">
                <tr className="border-b border-border">
                  <th className="py-1 text-left font-semibold">Price</th>
                  <th className="py-1 text-left font-semibold">Side of last close</th>
                  <th className="py-1 text-right font-semibold">Touches</th>
                  <th className="py-1 text-right font-semibold">Last touched</th>
                </tr>
              </thead>
              <tbody>
                {report.supportResistance.levels.map((l) => (
                  <tr key={`${l.price}-${l.role}`} className="border-b border-border">
                    <td className="py-1 font-mono tabular-nums text-text">{price(l.price)}</td>
                    <td className="py-1 text-muted">{l.role === 'resistance' ? 'above' : 'below'}</td>
                    <td className="py-1 text-right font-mono tabular-nums text-muted">{l.touches}</td>
                    <td className="py-1 text-right text-faint">{date(l.lastTouched)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="rounded-lg border border-border p-3" data-testid="floor-pivots">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-faint">Classic floor pivots</h3>
            <EvidenceBadge kind={report.floorPivots.kind} />
          </div>
          <p className="mt-1 text-[10.5px] leading-relaxed text-faint">{report.floorPivots.method}</p>
          {report.floorPivots.values ? (
            <>
              <div className="mt-2 grid grid-cols-5 gap-1.5 text-[11px]">
                {(['s2', 's1', 'pivot', 'r1', 'r2'] as const).map((k) => (
                  <div key={k} className="rounded border border-border2 px-2 py-1 text-center">
                    <p className="text-[10px] uppercase text-faint">{k === 'pivot' ? 'P' : k}</p>
                    <p className="font-mono tabular-nums text-text">{price(report.floorPivots.values![k])}</p>
                  </div>
                ))}
              </div>
              <p className="mt-1.5 text-[10px] text-faint">From the session dated {date(report.floorPivots.basedOn)}.</p>
            </>
          ) : (
            <p className="mt-2 text-[11px] text-muted">Not enough history.</p>
          )}
        </div>
      </div>

      <p className="text-[10.5px] text-faint">{report.note}</p>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <h3 className="text-[11px] font-bold uppercase tracking-wide text-faint">{title}</h3>
      <div className="mt-1">{children}</div>
    </div>
  );
}

function Row({ item }: { item: EvidenceItem }) {
  return (
    <details className="group border-b border-border py-1.5 last:border-b-0" data-testid={`evidence-${item.id}`}>
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-[11.5px] text-muted">{item.label}</span>
          <span className="block text-[10.5px] leading-relaxed text-faint">{item.kind === 'unavailable' ? item.reason : item.reading}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className={cn('font-mono text-[11.5px] tabular-nums', item.kind === 'unavailable' ? 'italic text-faint' : 'text-text')}>
            {formatValue(item)}
          </span>
          <EvidenceBadge kind={item.kind} />
        </span>
      </summary>
      <p className="mt-1 text-[10.5px] leading-relaxed text-faint">How: {item.method}</p>
    </details>
  );
}

function CloseChart({ series }: { series: TechnicalsReport['series'] }) {
  const width = 520;
  const height = 160;
  const closes = series.map((p) => p.c);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const points = series
    .map((p, i) => {
      const x = (i / Math.max(series.length - 1, 1)) * width;
      const y = max === min ? height / 2 : height - ((p.c - min) / (max - min)) * height;
      return `${x},${y}`;
    })
    .join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mt-3 h-40 w-full rounded bg-bg/40" role="img" aria-label="Daily closes">
      <polyline fill="none" stroke="currentColor" strokeWidth="2" className="text-accent" points={points} />
    </svg>
  );
}

function VolumeBars({ series }: { series: TechnicalsReport['series'] }) {
  const width = 520;
  const height = 60;
  const maxVolume = Math.max(...series.map((p) => p.v), 1);
  const barWidth = width / series.length;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mt-2 h-14 w-full rounded bg-bg/40" role="img" aria-label="Daily volume">
      {series.map((p, i) => {
        const h = (p.v / maxVolume) * height;
        return <rect key={p.t} x={i * barWidth} y={height - h} width={Math.max(barWidth - 1, 1)} height={h} className="fill-accent/60" />;
      })}
    </svg>
  );
}
