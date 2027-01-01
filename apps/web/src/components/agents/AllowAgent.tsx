'use client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { api } from '@/lib/api';

type Asked = { ok: false; problem: string } | { ok: true; account: string; name: string; goesTo: string; may: string[]; never: string[]; deny: string };

/** The server reads the question twice, here and when Allow is pressed. This page only shows its answer. */
export function AllowAgent() {
  const params = useSearchParams(), search = params.toString(), question = useMemo(() => Object.fromEntries(new URLSearchParams(search)), [search]);
  const q = useQuery({ queryKey: ['agents', 'ask', search], queryFn: () => api(`/agents/ask?${search}`) as Promise<Asked>, retry: false, staleTime: Infinity });
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState<string | null>(null), [done, setDone] = useState(false);

  async function allow() {
    setBusy(true); setFailed(null);
    try {
      const { to } = (await api('/agents/allow', { method: 'POST', body: JSON.stringify(question) })) as { to: string };
      setDone(true);
      window.location.assign(to);
    } catch (err) { setFailed((err as Error).message); setBusy(false); }
  }

  if (q.isPending) return <Skeleton className="h-[420px] w-full max-w-[460px]" />;
  if (!q.data) return <Unavailable reason="This cannot be checked right now. Nothing was connected." onRetry={() => void q.refetch()} busy={q.isFetching} />;
  if (!q.data.ok) return (
    <div className="flex w-full max-w-[460px] flex-col gap-4" data-testid="agent-problem">
      <h1 className="text-[26px] font-bold leading-[34px]">This cannot be connected</h1>
      <p className="text-[16px] leading-[25px]">{q.data.problem} Nothing was connected.</p>
      <UiLink href="/dashboard" className={buttonClasses({ className: 'self-start' })}>Go to StartOva</UiLink>
    </div>
  );
  const a = q.data;
  return (
    <div className="flex w-full max-w-[460px] flex-col gap-4" data-testid="agent-allow">
      <h1 className="text-[26px] font-bold leading-[34px]">Let your own AI use StartOva?</h1>
      <p className="text-[15px] leading-[23px]">{a.name} asks to connect to the account <b>{a.account}</b>. The answer goes to <b>{a.goesTo}</b>, which is this computer.</p>
      <List title="It may" items={a.may} />
      <List title="It can never" items={a.never} />
      <p className="text-[13px] text-muted">What it reads here goes to the company of your AI. Its answers do not pass StartOva’s check for advice. Press Allow only if you started this yourself just now. You can disconnect at any time under Intelligence, Agents.</p>
      {failed && <p role="alert" className="text-down-text">{failed}</p>}
      <div className="flex flex-wrap gap-2.5">
        <Button onClick={() => void allow()} disabled={busy}>{done ? 'Allowed, going back' : busy ? 'Connecting' : 'Allow'}</Button>
        <Button variant="outline" disabled={busy} onClick={() => window.location.assign(a.deny)}>Do not allow</Button>
      </div>
    </div>
  );
}

const List = ({ title, items }: { title: string; items: string[] }) => <section><h2 className="text-[14px] font-semibold">{title}</h2><ul className="list-disc space-y-1 pl-5 pt-1">{items.map((t) => <li key={t}>{t}</li>)}</ul></section>;
