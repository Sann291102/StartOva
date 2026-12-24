'use client';

import { useEffect, useState } from 'react';
import { Button, DataTable, Field, KeyValue, Section, SegmentedControl, Tabs, TextInput, Toggle, cn } from '@startova/ui';
import { admin, type EmailPreview } from '@/lib/api';
import { broadcastAudience, broadcastResult, type BroadcastRecipients } from '@/lib/broadcast';
import { Page, State, To, Wait, useAddress, useAsk, useRead } from '../parts';
import { count, many, plain, when } from '../words';

const MessageTabs = ({ current }: { current: string }) => <Tabs label="Messages" current={current} items={[{ href: '/messages', label: 'Announcement' }, { href: '/email-templates', label: 'Email templates' }]} />;
const word = (v: unknown) => (typeof v === 'string' ? v : null);
const part = (m: Record<string, unknown> | null, name: string) => (m?.[name] && typeof m[name] === 'object' ? (m[name] as Record<string, unknown>) : {});

/** Write to everybody (board "Admin-Messages"). Who gets it is counted by the server before anything can be sent. */
export function Announcement() {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [byEmail, setByEmail] = useState(false);
  const [who, setWho] = useState<(BroadcastRecipients & { everyone: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const before = useRead(admin.announcements, 'sent', 60_000);
  const act = useAsk(() => { setTitle(''); setBody(''); setByEmail(false); setWho(null); before.refresh(); });
  const ready = title.trim() !== '' && body.trim() !== '';
  const changed = <T,>(set: (v: T) => void) => (v: T) => { set(v); setWho(null); };
  const preview = async () => { setBusy(true); setError(null); try { setWho(await admin.notifications.broadcastRecipients()); } catch (e) { setError(e instanceof Error ? e.message : 'The customers could not be counted.'); } finally { setBusy(false); } };
  const send = () => { const sendId = crypto.randomUUID(); return who && act.ask({ title: `Send to ${many(who.accounts, 'customer', 'customers')}?`, effect: <>“{title.trim()}” goes out now. {broadcastAudience(who, byEmail)}</>, action: `Send to ${many(who.accounts, 'customer', 'customers')}`, reason: 'What is it for?', type: String(who.accounts), run: (reason) => admin.notifications.broadcast({ title: title.trim(), body: body.trim(), sendEmail: byEmail, reason, sendId }), after: 'Some customers may already have it. If you send it again here, only the others get it.', done: (a) => broadcastResult(a as { notified: number; emailed: number }) }); };
  return (
    <Page id="messages" title="Messages">
      <MessageTabs current="/messages" />
      <div className="grid items-start gap-x-8 gap-y-6 pb-6 pt-4 min-[1000px]:grid-cols-[minmax(0,1fr)_380px]">
        <Section title="New announcement" divider={false}>
          <div className="flex flex-col gap-3">
            <Field label="Title">{(c) => <TextInput {...c} maxLength={160} value={title} onChange={(e) => changed(setTitle)(e.target.value)} />}</Field>
            <Field label="Message">{(c) => <textarea {...c} maxLength={2000} rows={5} value={body} onChange={(e) => changed(setBody)(e.target.value)} className="w-full rounded-control border border-border2 bg-card px-2.5 py-2 text-[14px] text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" />}</Field>
            <Toggle label="Also send by email" checked={byEmail} onChange={changed(setByEmail)} />
            {error && <p role="alert" className="text-down-text">{error}</p>}
            <div><Button disabled={!ready || busy} onClick={() => void preview()}>{busy ? 'Counting…' : 'Preview'}</Button></div>
          </div>
        </Section>
        <section role="group" aria-label="Confirm announcement" className="flex flex-col gap-2.5 rounded-[12px] border border-border bg-card p-[18px]">
          <h2 className="text-[14px] font-semibold">Preview</h2>
          {!who ? <p className="text-[13px] text-muted">Write a title and a message, then press Preview. You see who gets it before anything is sent.</p> : (
            <>
              <h3 className="font-bold">{title.trim()}</h3><p className="whitespace-pre-wrap break-words">{body.trim()}</p>
              <KeyValue items={[{ label: 'Goes to', value: `${count(who.accounts)} of ${many(who.everyone, 'customer', 'customers')}` }, { label: 'Muted announcements', value: count(who.everyone - who.accounts) }, { label: 'By email', value: byEmail ? `Yes, ${count(who.emails)}` : 'No' }]} />
              <Button variant="danger" disabled={who.accounts === 0} onClick={send}>Send to {many(who.accounts, 'customer', 'customers')}</Button>
              <p className="text-[12px] text-muted">A sent message cannot be taken back. You are asked once more.</p>
            </>
          )}
        </section>
      </div>
      <Section title="Sent before"><Wait read={before} what="Earlier announcements">{(d) => <DataTable caption="Sent before" rows={d.announcements} rowKey={(a) => a.id} empty={<span className="text-[13px] text-muted">None since the console keeps them.</span>} columns={[
        { key: 'when', label: 'When', cell: (a) => when(a.createdAt) }, { key: 'title', label: 'Title', align: 'left', cell: (a) => word(part(a.metadata, 'asked').title) ?? '' },
        { key: 'reached', label: 'Reached', cell: (a) => { const n = part(a.metadata, 'answer').notified; return typeof n === 'number' ? count(n) : plain(word(a.metadata?.result)); } }, { key: 'by', label: 'By', align: 'left', cell: (a) => word(a.metadata?.operatorEmail) ?? '' },
      ]} />}</Wait></Section>
      {act.window}
    </Page>
  );
}

/** Every email StartOva can send (board "Admin-Email-Templates"). The preview is made by the server and shown without scripts. */
export function EmailTemplates() {
  const list = useRead(admin.emailTemplates, 'templates', 300_000);
  const sent = useRead(admin.emailDeliveries, 'deliveries', 30_000);
  const [asked, setKey] = useAddress('template', '');
  const [look, setLook] = useState<'html' | 'text'>('html');
  const [preview, setPreview] = useState<EmailPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = useAsk(sent.refresh);
  const templates = list.data?.templates ?? [];
  const current = templates.find((t) => t.key === asked) ?? templates[0];
  const key = current?.key;
  useEffect(() => {
    if (!key) return;
    let live = true;
    setPreview(null);
    setError(null);
    admin.emailPreview(key).then((p) => live && setPreview(p), (e: unknown) => live && setError(e instanceof Error ? e.message : 'The preview could not be made.'));
    return () => { live = false; };
  }, [key]);
  return (
    <Page id="email-templates" title="Messages">
      <MessageTabs current="/email-templates" />
      <Wait read={list} what="The templates" height="h-[420px]">{() => (
        <div className="grid items-start gap-x-8 gap-y-4 pb-6 pt-4 min-[1000px]:grid-cols-[250px_minmax(0,1fr)]">
          <nav aria-label="Templates" className="flex max-h-[640px] flex-col overflow-auto max-[999px]:max-h-[200px]">{templates.map((t) => <button key={t.key} type="button" aria-pressed={t.key === key} onClick={() => setKey(t.key)} className={cn('min-h-[34px] rounded-control px-2.5 text-left text-[13px] hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-[760px]:min-h-[44px]', t.key === key && 'bg-accent-bg font-semibold text-accent')}>{t.name}</button>)}</nav>
          {current && (
            <Section title={`${current.name}, version ${current.version}`} meta={current.description} divider={false} actions={<><SegmentedControl label="Show" options={[{ value: 'html', label: 'Designed' }, { value: 'text', label: 'Plain text' }]} value={look} onChange={setLook} /><Button variant="outline" disabled={act.busy} onClick={() => act.ask({ title: 'Send a test to yourself?', effect: 'It goes to your own address only.', action: 'Send test to me', danger: false, run: () => admin.emailTestSend(current.key), done: (a) => { const r = a as { to: string; status: string; error: string | null }; return r.error ? `Not sent: ${r.error}` : `${plain(r.status)}, to ${r.to}.`; } })}>Send test to me</Button></>}>
              {error ? <p role="alert" className="text-down-text">{error}</p> : !preview ? <p className="text-muted">One moment…</p> : <><p className="pb-2 text-[13px]"><span className="text-muted">Subject: </span>{preview.subject}</p>{look === 'html' ? <iframe title={`${current.name}, preview`} sandbox="" srcDoc={preview.html} className="h-[560px] w-full rounded-card border border-border bg-white" /> : <pre className="max-h-[560px] overflow-auto whitespace-pre-wrap rounded-card border border-border bg-card p-3 text-[13px]">{preview.text}</pre>}</>}
            </Section>
          )}
        </div>
      )}</Wait>
      <Section title="Recent deliveries" meta="Last 50, addresses hidden"><Wait read={sent} what="The deliveries">{(d) => <DataTable caption="Recent deliveries" rows={d.deliveries} rowKey={(r) => r.id} empty={<span className="text-[13px] text-muted">No email was sent yet.</span>} columns={[
        { key: 'when', label: 'When', cell: (r) => when(r.createdAt) }, { key: 'template', label: 'Template', align: 'left', cell: (r) => templates.find((t) => t.key === r.templateKey)?.name ?? plain(r.templateKey) }, { key: 'to', label: 'To', align: 'left', hideOnPhone: true, cell: (r) => <>{r.toAddress}{r.isTest && ', test'}</> },
        { key: 'status', label: 'Status', align: 'left', cell: (r) => <span title={r.lastError ?? undefined}><State tone={/fail|error|bounce/i.test(r.status) ? 'bad' : /sent|deliver/i.test(r.status) ? 'good' : 'none'}>{r.status === 'console' ? 'Not sent, no mail service here' : plain(r.status)}</State></span> }, { key: 'tries', label: 'Tries', cell: (r) => r.attempts },
      ]} />}</Wait><p className="pt-2"><To href="/audit">Who sent a test is in the audit log</To></p></Section>
      {act.window}
    </Page>
  );
}
