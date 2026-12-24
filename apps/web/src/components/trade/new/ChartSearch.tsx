'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Vela } from '@luxalgo/vela';
import { LineIcon, TextInput, cn } from '@startova/ui';
import { VELA_INDICATOR_ALIASES } from '@/lib/charts/vela/chartControl';
import { CHART_TOOLS, searchChart, type ChartHit } from '@/lib/charts/vela/chartTools';
import type { IndicatorInfo } from '@/lib/charts/vela/useIndicators';

const MOST = 12;
const names = (type: string) => VELA_INDICATOR_ALIASES.filter((e) => (e.type ?? e.id) === type).flatMap((e) => [e.label, ...e.aliases]);

/** The search beside the chart: every indicator and every drawing tool it has. Enter takes the first one. */
export function ChartSearch({ chart, all, on, toggle }: { chart: Vela | null; all: IndicatorInfo[]; on: string[]; toggle: (type: string) => void }) {
  const id = useId();
  const [words, setWords] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [armed, setArmed] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => searchChart(words, all, CHART_TOOLS, names).slice(0, MOST), [words, all]);

  // The tool in hand can also be put down on the chart itself.
  useEffect(() => {
    if (!chart) return undefined;
    const read = () => setArmed(CHART_TOOLS.find((x) => x.id === chart.drawings.getTool())?.label ?? null);
    return chart.on('drawing:tool', read);
  }, [chart]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [open]);

  const take = (hit: ChartHit | undefined) => {
    if (!hit || !chart) return;
    if (hit.kind === 'indicator') toggle(hit.id); else { chart.drawings.setTool(hit.id); box.current?.querySelector('input')?.blur(); }
    setWords('');
    setOpen(false);
  };
  const list = open && words.trim() !== '';
  return (
    <div ref={box} className="relative min-w-0 max-w-[230px] flex-[1_1_92px]" data-testid="chart-search">
      <TextInput type="search" role="combobox" aria-label="Search indicators and drawing tools" aria-expanded={list} aria-controls={id} aria-autocomplete="list" aria-activedescendant={list && hits[at] ? `${id}-${at}` : undefined} placeholder="Search" title="Search indicators and drawing tools" autoComplete="off" disabled={!chart} value={words}
        onChange={(e) => { setWords(e.target.value); setAt(0); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && list) { e.stopPropagation(); setOpen(false); }
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setAt((n) => (hits.length ? (n + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length : 0)); }
          else if (e.key === 'Enter' && list) { e.preventDefault(); take(hits[at]); }
        }} className="!min-h-[34px] !py-1 !text-[13px]" />
      {list && (
        <ul id={id} role="listbox" aria-label="Found" className="absolute left-0 top-full z-30 mt-1 max-h-[360px] w-[320px] overflow-auto rounded-[8px] border border-border2 bg-card p-1 text-[13px] shadow-elev3">
          {hits.map((h, i) => {
            const there = h.kind === 'indicator' && on.includes(h.id);
            return (
              <li key={h.kind + h.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerEnter={() => setAt(i)} onClick={() => take(h)} className={cn('flex min-h-[32px] cursor-pointer items-center gap-2 rounded-tag px-2', i === at && 'bg-hover')}>
                <span className="min-w-0 flex-1 truncate">{h.label}</span>
                <span className="shrink-0 text-[12px] text-muted">{h.kind === 'tool' ? 'Drawing tool' : there ? 'On, press to remove' : 'Indicator'}</span>
              </li>
            );
          })}
          {hits.length === 0 && <li className="px-2 py-2 text-muted">Nothing here is called “{words.trim()}”.</li>}
        </ul>
      )}
      {armed && !list && (
        <p role="status" data-testid="chart-tool-armed" className="absolute left-0 top-full z-30 mt-1 flex items-center gap-2 whitespace-nowrap rounded-[8px] border border-border2 bg-card px-2.5 py-1 text-[12px] shadow-elev3">
          {armed}: click on the chart to place it.
          <button type="button" aria-label="Put the tool down" onClick={() => chart?.drawings.setTool(null)} className="grid h-6 w-6 place-items-center rounded-tag hover:bg-hover"><LineIcon name="close" /></button>
        </p>
      )}
    </div>
  );
}
