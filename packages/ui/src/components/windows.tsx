'use client';

import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { cn } from '../lib/cn';
import { Button } from './Button';
import { LineIcon, UiLink } from './text';

/*
 * Windows and forms (board "Dialogs"): Dialog, ConfirmAction, SidePanel, Field,
 * TextInput, SelectInput, Toggle, LimitNote, Toast and FilterBar.
 */

/** Opens and closes the browser's own modal window: it keeps the focus inside and gives it back. */
function useModal(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return ref;
}

export interface DialogProps {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  /** Buttons, the main one first. */
  actions?: ReactNode;
  /** Keep the window open on Escape and outside clicks while something is being sent. */
  busy?: boolean;
  className?: string;
}

export function Dialog({ open, title, onClose, children, actions, busy, className }: DialogProps) {
  const ref = useModal(open);
  const id = useId();
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}
      onClick={(e) => { if (e.target === ref.current && !busy) onClose(); }}
      className={cn('w-[min(calc(100vw-24px),440px)] rounded-[12px] border border-border2 bg-card p-0 text-[14px] text-text shadow-elev3 backdrop:bg-black/50', className)}
    >
      {open && (
        <div className="flex flex-col gap-3 p-5">
          <h2 id={id} className="text-[17px] font-bold">{title}</h2>
          {children}
          {actions != null && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
    </dialog>
  );
}

export interface ConfirmActionProps {
  open: boolean;
  title: ReactNode;
  /** What will happen, with the number of positions, orders or people. */
  effect: ReactNode;
  /** Named after the action: "Close 1 position", never "OK". */
  action: string;
  /** What staying means: "Keep my balance". */
  stay: string;
  danger?: boolean;
  /** Ask why, and pass the answer on. The action waits for it. */
  reason?: { label: string; placeholder?: string };
  /** For what is hard to undo: this word must be typed first. */
  typeToConfirm?: string;
  busy?: boolean;
  error?: ReactNode;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

export function ConfirmAction({ open, title, effect, action, stay, danger = true, reason, typeToConfirm, busy, error, onConfirm, onClose }: ConfirmActionProps) {
  const [why, setWhy] = useState('');
  const [typed, setTyped] = useState('');
  // Emptied while drawing, not after it: an effect would wipe what is typed at once, and show the last reason for a moment.
  const [was, setWas] = useState(open);
  if (open !== was) { setWas(open); setWhy(''); setTyped(''); }
  const ready = (!reason || why.trim() !== '') && (!typeToConfirm || typed === typeToConfirm);
  return (
    <Dialog open={open} title={title} onClose={onClose} busy={busy} actions={
      <>
        <Button variant={danger ? 'danger' : 'primary'} disabled={!ready || busy} onClick={() => onConfirm(why.trim())}>{busy ? 'Working…' : action}</Button>
        <Button variant="outline" disabled={busy} onClick={onClose}>{stay}</Button>
      </>
    }>
      <div>{effect}</div>
      {reason && <Field label={reason.label}>{(p) => <TextInput {...p} value={why} maxLength={500} placeholder={reason.placeholder} onChange={(e) => setWhy(e.target.value)} />}</Field>}
      {typeToConfirm && <Field label={<>Type <b className="text-text">{typeToConfirm}</b> to go on</>}>{(p) => <TextInput {...p} value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />}</Field>}
      {error != null && <p role="alert" className="text-down-text">{error}</p>}
    </Dialog>
  );
}

/** Details at the right edge, over the page. */
export function SidePanel({ open, title, onClose, children, className }: { open: boolean; title: ReactNode; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useModal(open);
  const id = useId();
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={cn('fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-[min(100vw,420px)] border-0 border-l border-border2 bg-card p-0 text-[14px] text-text shadow-elev3 backdrop:bg-black/50', className)}>
      {open && (
        <div className="flex h-full flex-col">
          <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
            <h2 id={id} className="text-[17px] font-bold">{title}</h2>
            <button type="button" aria-label="Close" onClick={onClose} className="grid h-control w-control place-items-center rounded-control hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><LineIcon name="close" /></button>
          </header>
          <div className="min-h-0 flex-1 overflow-auto px-5 py-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}

export interface FieldControl {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

/** Label above, help or error below, tied to the control for screen readers. */
export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: (control: FieldControl) => ReactNode; className?: string }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={cn('flex flex-col gap-[5px] text-[13px] text-muted', className)}>
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': note != null ? `${id}-note` : undefined, 'aria-invalid': error != null ? true : undefined })}
      {note != null && <span id={`${id}-note`} role={error != null ? 'alert' : undefined} className={cn('text-[12px]', error != null && 'text-down-text')}>{note}</span>}
    </div>
  );
}

const box = 'min-h-[38px] w-full rounded-control border border-border2 bg-card px-2.5 py-[7px] text-[14px] text-text placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-55 aria-[invalid=true]:border-down max-[760px]:min-h-[44px]';
export function TextInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(box, className)} {...props} />;
}
export function SelectInput({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(box, className)} {...props} />;
}

/** One choice, on or off, in a line of a settings list. */
export function Toggle({ label, hint, checked, onChange, disabled }: { label: ReactNode; hint?: ReactNode; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <label className={cn('flex min-h-[44px] items-center gap-3 border-b border-border py-1.5 text-[14px] text-text', disabled && 'opacity-55')}>
      <span className="flex-1"><span id={id} className="block">{label}</span>{hint != null && <span id={`${id}-hint`} className="text-[12px] text-muted">{hint}</span>}</span>
      <input type="checkbox" role="switch" aria-labelledby={id} aria-describedby={hint != null ? `${id}-hint` : undefined} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 accent-[var(--fill)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" />
    </label>
  );
}

/** "2 of 5 used" beside the button it limits. Numbers come from the server. */
export function LimitNote({ used, limit, plansHref, className }: { used: number; limit: number; plansHref?: string; className?: string }) {
  return (
    <span className={cn('text-[12px] text-muted', className)}>
      {used} of {limit} used
      {used >= limit && plansHref && <>. <UiLink href={plansHref} className="text-accent hover:underline">See plans</UiLink></>}
    </span>
  );
}

/** A short result at the bottom. "Saved" leaves by itself; an error stays until it is closed. */
export function Toast({ message, tone = 'done', onClose, seconds = 6 }: { message: ReactNode; tone?: 'done' | 'error'; onClose: () => void; seconds?: number }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (tone === 'error') return;
    const t = setTimeout(() => close.current(), seconds * 1000);
    return () => clearTimeout(t);
  }, [tone, seconds, message]);
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className="fixed bottom-5 left-1/2 z-[130] flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-3 rounded-card border border-border2 bg-card px-4 py-2.5 text-[14px] shadow-elev3">
      <span className={tone === 'error' ? 'text-down-text' : 'text-up-text'}>{message}</span>
      <button type="button" aria-label="Close message" onClick={onClose} className="grid h-7 w-7 place-items-center rounded-tag text-muted hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><LineIcon name="close" size={14} /></button>
    </div>
  );
}

/** Filters above a list: how many are on, reset, and the number of results read out when it changes. */
export function FilterBar({ label, active, results, onReset, children, className }: { label: string; active: number; results?: string; onReset: () => void; children: ReactNode; className?: string }) {
  return (
    <div role="search" aria-label={label} className={cn('flex flex-wrap items-end gap-3', className)}>
      {children}
      {active > 0 && <Button variant="outline" onClick={onReset}>Reset {active === 1 ? '1 filter' : `${active} filters`}</Button>}
      <span role="status" className="pb-2 text-[12px] text-muted">{results}</span>
    </div>
  );
}
