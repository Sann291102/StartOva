'use client';

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Button, DataTable, Section, cn } from '@startova/ui';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { LAYOUTS, SIDE, TRADE_PANELS, layoutOf, movePanel, openPanel, panelsAt, resizeSide, type LayoutChoice, type Place, type TradePanel } from '@/lib/trade/layout';

const KIND = 'application/x-startova-panel';
const useLayout = () => [useWorkspaceStore((s) => s.tradeLayout), useWorkspaceStore((s) => s.setTradeLayout)] as const;

/**
 * One panel with its menu. It can be dragged by the handle, and everything the
 * mouse can do is in the menu for the keyboard and for a finger.
 */
export function PanelBox({ kind, place, children }: { kind: TradePanel; place: Place; children: ReactNode }) {
  const [layout, set] = useLayout();
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [open]);
  const close = () => { setOpen(false); button.current?.focus(); };
  const run = (f: () => void) => () => { setOpen(false); f(); };
  const here = panelsAt(layout, place).map((p) => p.kind);
  const i = here.indexOf(kind);
  const items: Array<[string, (() => void) | null]> = [
    ['Move up', i > 0 ? () => set(movePanel(layout, kind, place, here[i - 1])) : null],
    ['Move down', i < here.length - 1 ? () => set(movePanel(layout, here[i + 1]!, place, kind)) : null],
    ['Move left', place === 'right' ? () => set(movePanel(layout, kind, 'middle')) : null],
    ['Move right', place !== 'right' ? () => set(movePanel(layout, kind, 'right')) : null],
    ['Move below the chart', place !== 'below' ? () => set(movePanel(layout, kind, 'below')) : null],
    ['Make wider', place === 'right' && layout.side < SIDE.max ? () => set(resizeSide(layout, layout.side + SIDE.step)) : null],
    ['Make narrower', place === 'right' && layout.side > SIDE.min ? () => set(resizeSide(layout, layout.side - SIDE.step)) : null],
    ['Close', () => set(openPanel(layout, kind, false))],
  ];
  const drop = (e: DragEvent) => {
    const from = e.dataTransfer.getData(KIND) as TradePanel;
    setOver(false);
    if (!(from in TRADE_PANELS)) return;
    e.preventDefault();
    e.stopPropagation();
    set(movePanel(layout, from, place, kind));
  };
  return (
    <div ref={box} data-panel={kind} className={cn('relative min-w-0 rounded-card', over && 'outline outline-2 outline-accent')} onDragOver={(e) => { if (e.dataTransfer.types.includes(KIND)) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)} onDrop={drop}>
      {children}
      <div className="absolute -right-[22px] top-1.5 z-[3] max-[1000px]:hidden">
        <button
          ref={button}
          type="button"
          draggable
          onDragStart={(e) => { e.dataTransfer.setData(KIND, kind); e.dataTransfer.effectAllowed = 'move'; }}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`${TRADE_PANELS[kind]}: move or close`}
          title="Drag to move, press for more"
          onClick={() => setOpen(!open)}
          className={"grid h-7 w-[22px] cursor-grab place-items-center rounded-tag text-muted hover:bg-hover hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="8" cy="5" r="2" /><circle cx="16" cy="5" r="2" /><circle cx="8" cy="12" r="2" /><circle cx="16" cy="12" r="2" /><circle cx="8" cy="19" r="2" /><circle cx="16" cy="19" r="2" /></svg>
        </button>
        {open && (
          <div role="menu" aria-label={TRADE_PANELS[kind]} className="absolute right-0 top-full z-20 mt-1 w-[190px] rounded-card border border-border2 bg-card py-1 shadow-elev3" onKeyDown={(e) => {
            const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
            const n = all.indexOf(document.activeElement as HTMLElement);
            if (e.key === 'Escape') close();
            else if (e.key === 'Tab') setOpen(false);
            else if (e.key === 'ArrowDown') { e.preventDefault(); all[(n + 1) % all.length]?.focus(); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); all[(n - 1 + all.length) % all.length]?.focus(); }
          }}>
            {items.map(([label, act]) => act && <button key={label} type="button" role="menuitem" tabIndex={-1} onClick={run(act)} className="block min-h-[34px] w-full px-3 text-left text-[13px] text-text hover:bg-hover focus-visible:bg-accent-bg focus-visible:outline-none">{label}</button>)}
          </div>
        )}
      </div>
    </div>
  );
}

/** A place that takes a dropped panel at its end. Empty ones appear only while something is dragged. */
export function PlaceBox({ place, className, children }: { place: Exclude<Place, 'main'>; className?: string; children?: ReactNode }) {
  const [layout, set] = useLayout();
  const [over, setOver] = useState(false);
  return (
    <div
      data-place={place}
      className={cn('flex min-w-0 flex-col gap-4', over && 'rounded-card outline-dashed outline-2 outline-accent', className)}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(KIND)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => {
        const kind = e.dataTransfer.getData(KIND) as TradePanel;
        setOver(false);
        if (!(kind in TRADE_PANELS)) return;
        e.preventDefault();
        set(movePanel(layout, kind, place));
      }}
    >
      {children}
    </div>
  );
}

/** True while a panel is being dragged anywhere on the page. */
export function useDragging(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const start = (e: globalThis.DragEvent) => { if (e.dataTransfer?.types.includes(KIND)) setTimeout(() => setOn(true)); };
    const end = () => setOn(false);
    window.addEventListener('dragstart', start);
    window.addEventListener('dragend', end);
    // First of all listeners: a panel that takes the drop stops it, and one that moved is no longer there for `dragend`.
    window.addEventListener('drop', end, true);
    return () => { window.removeEventListener('dragstart', start); window.removeEventListener('dragend', end); window.removeEventListener('drop', end, true); };
  }, []);
  return on;
}

/** The small pictures of the board, drawn from the layout itself. */
function Picture({ choice }: { choice: LayoutChoice }) {
  const l = layoutOf(choice.id);
  const has = (p: Place) => panelsAt(l, p).length;
  const right = has('right') + (choice.tara ? 1 : 0);
  const middle = has('middle');
  const w = 190 - (right ? 62 : 0) - (middle ? 64 : 0);
  const h = has('below') ? 60 : 94;
  const box = (x: number, y: number, bw: number, bh: number, key: string, main = false) => <rect key={key} x={x} y={y} width={bw} height={bh} rx="2" fill={main ? 'var(--accent-bg)' : 'var(--hover)'} stroke="var(--border2)" />;
  return (
    <svg viewBox="0 0 192 96" className="w-full" aria-hidden="true">
      {box(1, 1, w, h, 'm', true)}
      {has('below') > 0 && box(1, 64, w, 31, 'b')}
      {middle > 0 && box(w + 4, 1, 61, 94, 'c')}
      {Array.from({ length: right }, (_, n) => box(131, 1 + n * (94 / right + 1), 60, 94 / right - (right > 1 ? 1.5 : 0), `r${n}`))}
    </svg>
  );
}

/** Board "Trade-Layouts". */
export function Layouts({ onChosen }: { onChosen: () => void }) {
  const [layout, set] = useLayout();
  const apply = useWorkspaceStore((s) => s.applyLayout);
  const tara = useWorkspaceStore((s) => s.setAiDockOpen);
  const list = (open: boolean) => layout.panels.filter((p) => p.open === open);
  const table = (open: boolean) => (
    <DataTable caption={open ? 'Open panels' : 'Closed panels'} rows={list(open)} rowKey={(p) => p.kind} empty={<span className="text-[13px] text-muted">None.</span>} columns={[
      { key: 'name', label: 'Panel', width: '60%', cell: (p) => TRADE_PANELS[p.kind] },
      { key: 'action', label: 'Action', cell: (p) => <Button variant="outline" size="sm" className="!min-h-[28px] max-[760px]:!min-h-[44px]" aria-label={`${open ? 'Close' : 'Open'} ${TRADE_PANELS[p.kind]}`} onClick={() => set(openPanel(layout, p.kind, !open))}>{open ? 'Close' : 'Open'}</Button> },
    ]} />
  );
  return (
    <div data-testid="trade-layouts">
      <Section title="Layouts" divider={false} actions={<><Button variant="outline" disabled={!layout.changed} onClick={() => apply(layout.id)}>Reset this layout</Button><Button variant="outline" onClick={onChosen}>Back to the chart</Button></>}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-3">
          {LAYOUTS.map((l) => (
            <button key={l.id} type="button" aria-pressed={l.id === layout.id} onClick={() => { apply(l.id); if (l.tara) tara(true); }} className={cn('rounded-card border bg-card p-3 text-left hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent', l.id === layout.id ? 'border-accent' : 'border-border2')}>
              <Picture choice={l} />
              <b className="block pt-2 text-[14px]">{l.name}{l.id === layout.id && layout.changed && <span className="font-normal text-muted">, changed</span>}</b>
              <span className="text-[12px] text-muted">{l.about}</span>
            </button>
          ))}
        </div>
      </Section>
      <div className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-x-8 gap-y-5">
        <Section title="Closed panels">{table(false)}</Section>
        <Section title="Open panels">{table(true)}</Section>
        <Section title="Moving panels"><p className="text-[13px]">Drag a panel by its six dots, or press them for its menu: move up, down, left, right or below the chart, make it wider, or close it. Your layout is saved on your account. On a phone the panels stand under each other.</p></Section>
      </div>
    </div>
  );
}
