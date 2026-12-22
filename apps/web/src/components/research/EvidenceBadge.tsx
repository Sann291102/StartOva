import { cn } from '@startova/ui';
import type { EvidenceKind } from '@/lib/research/technicals';

/**
 * What KIND of evidence a value is (Task 3, 2026-12-22). One badge and one
 * legend, shared by every Research panel, so a calculation never reads as a
 * market fact and an AI sentence never reads as data.
 *
 * Neutral colours only: green and red mean gains and losses in this design
 * system, and none of these kinds is a direction.
 */

export const EVIDENCE_LABEL: Record<EvidenceKind, string> = {
  verified: 'Verified data',
  calculated: 'Calculated',
  observation: 'Historical observation',
  ai: 'AI interpretation',
  unavailable: 'Unavailable',
};

export const EVIDENCE_MEANING: Record<EvidenceKind, string> = {
  verified: 'As reported by the market-data source.',
  calculated: 'A stated formula applied to that data.',
  observation: 'What the price history shows. Not a forecast.',
  ai: 'Written by a language model from the data shown. Check it against the data.',
  unavailable: 'Could not be measured; the reason is given. Nothing is filled in.',
};

const STYLE: Record<EvidenceKind, string> = {
  verified: 'border-border2 bg-hover text-text',
  calculated: 'border-accent bg-accent-bg text-accent',
  observation: 'border-border2 bg-bg text-muted',
  ai: 'border-amber bg-amber-bg text-amber',
  unavailable: 'border-dashed border-border2 bg-transparent text-faint',
};

export function EvidenceBadge({ kind, className }: { kind: EvidenceKind; className?: string }) {
  return (
    <span
      data-evidence={kind}
      title={EVIDENCE_MEANING[kind]}
      className={cn('inline-flex shrink-0 items-center rounded border px-1.5 py-0 text-[9px] font-semibold uppercase tracking-wide', STYLE[kind], className)}
    >
      {EVIDENCE_LABEL[kind]}
    </span>
  );
}

export function EvidenceLegend({ kinds, className }: { kinds?: EvidenceKind[]; className?: string }) {
  const shown = kinds ?? (['verified', 'calculated', 'observation', 'ai', 'unavailable'] as EvidenceKind[]);
  return (
    <ul aria-label="What the labels mean" className={cn('flex flex-wrap gap-x-4 gap-y-1.5 text-[10.5px] text-faint', className)}>
      {shown.map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <EvidenceBadge kind={k} />
          <span>{EVIDENCE_MEANING[k]}</span>
        </li>
      ))}
    </ul>
  );
}
