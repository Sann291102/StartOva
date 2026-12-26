'use client';

import { useEffect, useState } from 'react';
import type { Vela } from '@luxalgo/vela';
import { Button, Dialog, Field, TextInput } from '@startova/ui';
import { CHART_TOOLS } from '@/lib/charts/vela/chartTools';
import { fmt } from '@/lib/format';

const toolName = (type: string) => CHART_TOOLS.find((t) => t.id === type)?.label ?? 'Drawing';
const link = 'min-h-[28px] rounded-tag px-1 text-[13px] text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]';

/** Every drawing of the open chart: name it, hide it, lock it, take it away, or keep several together under one name. */
export function Drawings({ chart, open, onClose }: { chart: Vela | null; open: boolean; onClose: () => void }) {
  const [, again] = useState(0);
  const [chosen, setChosen] = useState<string[]>([]);
  const [name, setName] = useState('');
  useEffect(() => {
    if (!chart || !open) return undefined;
    setChosen([]); setName('');
    const read = () => again((n) => n + 1);
    const off = [chart.on('drawing:created', read), chart.on('drawing:edited', read), chart.on('drawing:removed', read), chart.on('drawing:history', read), chart.on('drawing:groups', read), chart.on('drawing:replaced', read)];
    return () => off.forEach((f) => f());
  }, [chart, open]);
  const all = open && chart ? chart.drawings.all() : [];
  const groups = open && chart ? chart.drawings.groups() : [];
  const loose = all.filter((d) => !groups.some((g) => g.ids.includes(d.id)));
  const rows = [
    ...groups.map((g) => ({ key: g.id, ids: g.ids, title: g.name, detail: g.ids.length === 1 ? toolName(all.find((d) => d.id === g.ids[0])?.type ?? '') : `${g.ids.length} drawings` })),
    ...loose.map((d) => ({ key: d.id, ids: [d.id], title: toolName(d.type), detail: d.anchors[0] ? `At ${fmt(d.anchors[0].price)}` : '' })),
  ];
  const patch = (ids: string[], change: { visible?: boolean; locked?: boolean }) => { chart?.drawings.updateMany(ids.map((id) => ({ id, patch: change }))); again((n) => n + 1); };
  const ids = rows.filter((r) => chosen.includes(r.key)).flatMap((r) => r.ids);
  const keep = () => {
    if (!chart || ids.length === 0 || !name.trim()) return;
    const rest = groups.map((g) => ({ ...g, ids: g.ids.filter((id) => !ids.includes(id)) })).filter((g) => g.ids.length > 0);
    chart.drawings.setGroups([...rest, { id: `g-${Date.now()}`, name: name.trim().slice(0, 40), ids }]);
    setChosen([]); setName('');
  };
  return (
    <Dialog open={open} onClose={onClose} title={`My drawings, ${all.length}`} className="!w-[min(calc(100vw-24px),640px)]" actions={<Button variant="outline" onClick={onClose}>Close</Button>}>
      {rows.length === 0 ? <p className="text-[14px]">Nothing is drawn on this chart yet.</p> : (
        <>
          <ul className="max-h-[46vh] overflow-y-auto" aria-label="My drawings">
            {rows.map((r) => {
              const mine = all.filter((d) => r.ids.includes(d.id));
              const hidden = mine.every((d) => !d.visible), locked = mine.every((d) => d.locked);
              return (
                <li key={r.key} className="flex flex-wrap items-center gap-x-3 border-b border-border py-1.5 text-[14px]">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5"><input type="checkbox" checked={chosen.includes(r.key)} onChange={() => setChosen((c) => (c.includes(r.key) ? c.filter((k) => k !== r.key) : [...c, r.key]))} className="h-4 w-4 accent-[var(--fill)]" /><span className="truncate font-semibold">{r.title}</span><span className="shrink-0 text-[12px] text-muted">{r.detail}{hidden && ', hidden'}{locked && ', locked'}</span></label>
                  <span className="flex gap-2">
                    <button type="button" className={link} aria-label={`${hidden ? 'Show' : 'Hide'} ${r.title}`} onClick={() => patch(r.ids, { visible: hidden })}>{hidden ? 'Show' : 'Hide'}</button>
                    <button type="button" className={link} aria-label={`${locked ? 'Unlock' : 'Lock'} ${r.title}`} onClick={() => patch(r.ids, { locked: !locked })}>{locked ? 'Unlock' : 'Lock'}</button>
                    <button type="button" className={link} aria-label={`Delete ${r.title}`} onClick={() => chart?.drawings.removeMany(r.ids)}>Delete</button>
                  </span>
                </li>
              );
            })}
          </ul>
          <form onSubmit={(e) => { e.preventDefault(); keep(); }} className="flex items-end gap-2">
            <Field label={ids.length > 1 ? `One name for these ${ids.length}` : 'Name of the chosen drawing'} className="flex-1">{(c) => <TextInput {...c} maxLength={40} value={name} disabled={ids.length === 0} placeholder={ids.length === 0 ? 'Choose one or more first' : undefined} onChange={(e) => setName(e.target.value)} />}</Field>
            <Button type="submit" disabled={ids.length === 0 || !name.trim()}>{ids.length > 1 ? 'Group them' : 'Name it'}</Button>
          </form>
        </>
      )}
    </Dialog>
  );
}
