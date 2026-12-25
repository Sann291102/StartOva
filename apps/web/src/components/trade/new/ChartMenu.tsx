'use client';

import { useEffect, useRef, useState } from 'react';
import type { Vela } from '@luxalgo/vela';
import { Button } from '@startova/ui';
import { Drawings } from './Drawings';
import { savePicture } from './useChartExtras';

/** What the chart can do besides candles and indicators. It stands beside the row of the chart, so the row stays short. */
export function ChartMenu({ chart, name, time, onOpen }: { chart: Vela | null; name: string; time: string; /** The pages of the chart; left out where they do not exist. */ onOpen?: (page: 'several' | 'tools') => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(false);
  const [said, setSaid] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); box.current?.querySelector('button')?.focus(); } };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key, true); };
  }, [open]);
  const item = (label: string, run: () => void, off = false, stay = false) => (
    <button type="button" disabled={off} onClick={() => { run(); if (!stay) setOpen(false); }} className="flex min-h-[36px] w-full items-center rounded-tag px-2.5 text-left text-[13px] hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-55 max-[760px]:min-h-[44px]">{label}</button>
  );
  return (
    <div ref={box} className="relative">
      <Button variant="outline" aria-expanded={open} disabled={!chart} onClick={() => { setSaid(''); setOpen(!open); }}>Chart tools</Button>
      {open && chart && (
        <div role="group" aria-label="Chart tools" className="absolute right-0 top-full z-40 mt-1 w-[210px] rounded-[8px] border border-border2 bg-card p-1 shadow-elev3 max-[760px]:left-0 max-[760px]:right-auto">
          {onOpen && item('Several charts', () => onOpen('several'))}
          {onOpen && item('Styles, events, alert on a line', () => onOpen('tools'))}
          {item('Undo', () => { chart.drawings.undo(); setSaid('Undone.'); }, !chart.drawings.canUndo(), true)}
          {item('Redo', () => { chart.drawings.redo(); setSaid('Done again.'); }, !chart.drawings.canRedo(), true)}
          {item('My drawings', () => setList(true))}
          {item('Save picture', () => setSaid(savePicture(chart, name, time) ? 'The picture is saved.' : 'This browser cannot make the picture.'), false, true)}
          <p role="status" className="px-2.5 text-[12px] text-muted">{said}</p>
        </div>
      )}
      <Drawings chart={chart} open={list} onClose={() => setList(false)} />
    </div>
  );
}
