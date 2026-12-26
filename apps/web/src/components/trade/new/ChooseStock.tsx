'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { Button, Dialog, Field, TextInput } from '@startova/ui';
import { usePrices } from '@/lib/hooks/usePrices';
import { HEADLINE_INDICES } from '@/lib/reference/instruments';

/** Asks for one stock or index that StartOva has a price for. */
export function ChooseStock({ open, title, action, not, onClose, onChosen }: { open: boolean; title: string; action: string; /** Not possible, because it is there already. */ not?: string; onClose: () => void; onChosen: (symbol: string) => void }) {
  return <Dialog open={open} title={title} onClose={onClose}>{open && <Form action={action} not={not} onChosen={(s) => { onChosen(s); onClose(); }} />}</Dialog>;
}

function Form({ action, not, onChosen }: { action: string; not?: string; onChosen: (symbol: string) => void }) {
  const { quotes, stocks, etfs, commodities } = usePrices();
  const names = useMemo(() => new Map([...(quotes ?? []), ...(stocks ?? []), ...(etfs ?? []), ...(commodities ?? [])].map((q) => [q.symbol, q.displayName ?? q.symbol])), [quotes, stocks, etfs, commodities]);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string>();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const symbol = typed.trim().toUpperCase();
    if (symbol === not) setError('This one is on the chart already.');
    else if (!names.has(symbol)) setError('StartOva has no price for this name. Choose one from the list.');
    else onChosen(symbol);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Field label="Stock or index" error={error}>
        {(c) => <TextInput {...c} autoFocus list="choose-stock" autoComplete="off" autoCapitalize="characters" maxLength={40} placeholder="Symbol" value={typed} onChange={(e) => { setTyped(e.target.value); setError(undefined); }} />}
      </Field>
      <datalist id="choose-stock">{Array.from(names, ([symbol, name]) => <option key={symbol} value={symbol}>{name}</option>)}</datalist>
      <div className="flex flex-wrap gap-2">{HEADLINE_INDICES.filter((i) => i.symbol !== not && names.has(i.symbol)).slice(0, 4).map((i) => <Button key={i.symbol} variant="outline" onClick={() => onChosen(i.symbol)}>{i.name}</Button>)}</div>
      <Button type="submit" disabled={!typed.trim()}>{action}</Button>
    </form>
  );
}
