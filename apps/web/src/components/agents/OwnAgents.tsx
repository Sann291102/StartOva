'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, SidePanel, cn } from '@startova/ui';
import { api } from '@/lib/api';

interface Connections { allowed: boolean; command: string | null; connected: Array<{ id: string; name: string; connectedAt: string; lastUsedAt: string | null }> }
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
/** Active means: it asked something within the last five minutes. */
const active = (iso: string | null) => !!iso && Date.now() - Date.parse(iso) < 5 * 60_000;

/**
 * The button "Your own AI" with its dot, and the window behind it: the one line to copy,
 * what is connected, when it was last active, and Disconnect. Where the server has this
 * switched off, or for an account it is not open to, there is no button.
 */
export function OwnAgents() {
  const [open, setOpen] = useState(false), [copied, setCopied] = useState(false);
  // While the window is open it looks every few seconds, so a new connection appears by itself.
  const q = useQuery({ queryKey: ['agents', 'connections'], queryFn: () => api('/agents/connections') as Promise<Connections>, retry: false, staleTime: 20_000, refetchInterval: open ? 4_000 : false });
  const end = useMutation({ mutationFn: (id: string) => api(`/agents/connections/${id}`, { method: 'DELETE' }), onSettled: () => void q.refetch() });
  const d = q.data;
  if (!d || (!d.allowed && d.connected.length === 0)) return null;
  const on = d.connected.length > 0;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} data-testid="own-agents" data-connected={d.connected.length}>
        <span aria-hidden="true" className={cn('mr-2 inline-block h-[8px] w-[8px] rounded-full', on ? 'bg-up' : 'border border-border2')} />Your own AI<span className="sr-only">{on ? `, ${d.connected.length} connected` : ', not connected'}</span>
      </Button>
      <SidePanel open={open} title="Connect your own AI" onClose={() => setOpen(false)}>
        <div className="flex flex-col gap-5" data-testid="own-agents-panel">
          <p>Claude Code on this computer can use StartOva with your own Claude plan. There is no key to copy: you sign in to StartOva and press Allow.</p>
          {d.command && (
            <ol className="list-decimal space-y-3 pl-5">
              <li>Run this once in a terminal:
                <code className="mt-1.5 block break-all rounded-control border border-border bg-bg px-3 py-2 text-[13px]" data-testid="own-agents-command">{d.command}</code>
                <Button size="sm" variant="outline" className="mt-2" onClick={() => void navigator.clipboard.writeText(d.command!).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : 'Copy'}</Button>
              </li>
              <li>Start <code>claude</code>, type <code>/mcp</code>, choose startova and sign in. Your browser opens, and you press Allow.</li>
              <li>Ask it, for example: “Test the EMA cross on NIFTY with StartOva and tell me if it beat holding.”</li>
            </ol>
          )}
          <section>
            <h3 className="pb-1 font-semibold">Connected</h3>
            {!on ? <p className="text-[13px] text-muted">Nothing yet. It appears here by itself.</p> : (
              <ul>{d.connected.map((c) => (
                <li key={c.id} className="flex items-center gap-3 border-b border-border py-2.5" data-testid="own-agent">
                  <span aria-hidden="true" className={cn('h-[8px] w-[8px] shrink-0 rounded-full', active(c.lastUsedAt) ? 'bg-up' : 'bg-flat')} />
                  <span className="min-w-0 flex-1"><b className="block font-semibold">{c.name}</b><span className="text-[12px] text-muted">{c.lastUsedAt ? `Last active ${when(c.lastUsedAt)}` : `Connected ${when(c.connectedAt)}, not used yet`}</span></span>
                  <Button size="sm" variant="outline" disabled={end.isPending} onClick={() => end.mutate(c.id)}>Disconnect</Button>
                </li>
              ))}</ul>
            )}
            {end.error && <p role="alert" className="pt-2 text-[13px] text-down-text">{(end.error as Error).message}</p>}
          </section>
          <p className="text-[12px] text-muted">It can measure and test. It cannot place orders, run your bots, or see your paper account. What it reads goes to the company of your AI, and its answers do not pass StartOva’s check for advice. Changing your password disconnects everything.</p>
        </div>
      </SidePanel>
    </>
  );
}
