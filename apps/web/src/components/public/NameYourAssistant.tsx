'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Button, TextInput } from '@startova/ui';
import { readLocalPersonaName, validatePersonaName, writeLocalPersonaName } from '@/lib/assistant/persona';

/** A name for Tara before there is an account. The server checks it here and again at sign-up. */
export function NameYourAssistant() {
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setChosen(readLocalPersonaName()), []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const wanted = name.trim();
    if (!wanted) return;
    setBusy(true);
    setError(null);
    try {
      const answer = await validatePersonaName(wanted);
      if (!answer.ok) return setError(answer.message ?? 'Try a different name.');
      writeLocalPersonaName(answer.name ?? wanted);
      setChosen(answer.name ?? wanted);
      setName('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pt-[18px]">
      <h3 className="text-[17px] font-semibold leading-6">Name your assistant</h3>
      <p className="pb-2.5 pt-1 text-muted">Whatever you pick is what she answers to once you are inside. The name moves to your account when you sign up.</p>
      <form onSubmit={submit} className="flex gap-2">
        <TextInput aria-label="Name your AI" aria-invalid={error ? true : undefined} aria-describedby="assistant-name-note" placeholder="Type a name" maxLength={24} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} className="!min-h-[44px]" />
        <Button type="submit" variant="outline" disabled={busy || !name.trim()}>Use it</Button>
      </form>
      <p id="assistant-name-note" role="status" className={error ? 'pt-1.5 text-[13px] text-amber' : 'pt-1.5 text-[13px] text-up-text'}>{error ?? (chosen && `She answers to ${chosen}.`)}</p>
    </div>
  );
}
