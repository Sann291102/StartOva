'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ConfirmAction, DataTable, Dialog, Field, KeyValue, Section, Skeleton, Tag, TextInput, Toggle, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { ApiError, api, apiForThisSession } from '@/lib/api';
import { buildAccountExport, downloadFile, toCsv, todayStamp } from '@/lib/settings/export';
import { fetchHoldings, fetchOrders, fetchPositions, fetchTrades } from '@/lib/oms';
import { useSessionStore } from '@/lib/store/sessionStore';
import { Line, Saved, SettingsPage, Unread, useChoices } from './parts';

const said = (err: unknown) => (err instanceof ApiError && err.status < 500 && err.message ? err.message : 'It did not work. Try again in a moment.');
const when = (iso: string, time = true) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}), timeZone: 'Asia/Kolkata' });
const useSignedIn = () => useSessionStore((s) => s.status === 'authenticated');

// ------------------------------------------------------------------ security

interface SignIn { id: string; createdAt: string; expiresAt: string; current: boolean }

export function Security() {
  const signedIn = useSignedIn();
  const client = useQueryClient();
  const links = useLinks();
  const sessions = useQuery({ queryKey: ['auth', 'sessions'], queryFn: () => apiForThisSession('/auth/sessions/list') as Promise<{ sessions: SignIn[] }>, enabled: signedIn });
  const [asking, setAsking] = useState(false);
  const leave = useMutation({ mutationFn: () => apiForThisSession('/auth/sessions/revoke-others'), onSuccess: () => { setAsking(false); void client.invalidateQueries({ queryKey: ['auth', 'sessions'] }); } });
  const others = sessions.data?.sessions.filter((s) => !s.current).length ?? 0;
  const devices = `${others} other ${others === 1 ? 'session' : 'sessions'}`;
  return (
    <SettingsPage title="Security" lead="Your password and signed-in devices." needs="keep your account safe">
      <Section title="Change password">
        {links.data && !links.data.password ? <p>This account has no password. <UiLink href="/reset" className="text-accent hover:underline">Set a password by email</UiLink>.</p> : <Password onDone={() => void sessions.refetch()} />}
      </Section>
      <Section title="Second step at sign-in"><TwoFactor /></Section>
      <Section title="Active sessions" id="sessions">
        {sessions.isError && !sessions.data ? <Unavailable reason="Your sessions cannot be loaded right now." onRetry={() => void sessions.refetch()} busy={sessions.isFetching} /> : !sessions.data ? <Skeleton className="h-[90px] w-full" /> : (
          <>
            <DataTable caption="Active sessions" rows={sessions.data.sessions} rowKey={(s) => s.id} columns={[
              { key: 'from', label: 'Signed in', cell: (s) => when(s.createdAt) },
              { key: 'to', label: 'Valid until', align: 'left', cell: (s) => when(s.expiresAt, false) },
              { key: 'this', label: <span className="sr-only">Device</span>, cell: (s) => s.current && <Tag tone="accent">This device</Tag> },
            ]} />
            <p className="py-2.5 text-[12px] text-muted">StartOva does not record the device or place of a session, so no row names one.</p>
            {others > 0 && <Button variant="danger" onClick={() => setAsking(true)}>Sign out {devices}</Button>}
          </>
        )}
      </Section>
      <ConfirmAction open={asking} title={`Sign out ${devices}?`} effect="They are signed out at once and need to sign in again. This device stays signed in." action={`Sign out ${devices}`} stay="Leave them" busy={leave.isPending} error={leave.isError ? said(leave.error) : null} onConfirm={() => leave.mutate()} onClose={() => { leave.reset(); setAsking(false); }} />
    </SettingsPage>
  );
}

function Password({ onDone }: { onDone: () => void }) {
  const [now, setNow] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const change = useMutation({
    mutationFn: () => apiForThisSessionWith('/auth/password/change', { currentPassword: now, newPassword: next }),
    onSuccess: () => { setNow(''); setNext(''); setAgain(''); onDone(); },
  });
  const weak = next !== '' && (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) ? 'At least 8 characters with a letter and a number.' : undefined;
  const differs = again !== '' && again !== next ? 'The two are not the same.' : undefined;
  const field = (label: string, value: string, set: (v: string) => void, auto: string, error?: string) => (
    <Field label={label} error={error}>{(c) => <TextInput {...c} type="password" autoComplete={auto} maxLength={200} value={value} onChange={(e) => { change.reset(); set(e.target.value); }} />}</Field>
  );
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!change.isPending && now && next && !weak && again === next) change.mutate(); }} className="flex flex-col items-start gap-2.5">
      <div className="grid w-full items-start gap-x-[18px] gap-y-3 min-[760px]:grid-cols-3">
        {field('Current password', now, setNow, 'current-password')}
        {field('New password', next, setNext, 'new-password', weak)}
        {field('New password again', again, setAgain, 'new-password', differs)}
      </div>
      <Button type="submit" disabled={change.isPending || !now || !next || !!weak || again !== next}>{change.isPending ? 'Changing…' : 'Change password'}</Button>
      {change.isError && <p role="alert" className="text-down-text">{said(change.error)}</p>}
      {change.isSuccess && <p role="status" className="text-up-text">Your password is changed. Every other device is signed out.</p>}
      <p className="text-[12px] text-muted">Signs out every other device.</p>
    </form>
  );
}
/** The session number goes along, so the server knows which sign-in stays open. */
async function apiForThisSessionWith(path: string, body: object) {
  await apiForThisSession('/auth/sessions/list');
  return api(path, { method: 'POST', body: JSON.stringify(body) });
}

function TwoFactor() {
  const client = useQueryClient();
  const status = useQuery({ queryKey: ['auth', 'totp'], queryFn: () => api('/auth/totp') as Promise<{ enabled: boolean; pending: boolean }>, enabled: useSignedIn() });
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const begin = useMutation({ mutationFn: () => api('/auth/totp/begin', { method: 'POST', body: '{}' }) as Promise<{ secret: string; uri: string }>, onSuccess: setSetup });
  const confirm = useMutation({
    mutationFn: () => api('/auth/totp/confirm', { method: 'POST', body: JSON.stringify({ code }) }) as Promise<{ recoveryCodes: string[] }>,
    onSuccess: (r) => { setRecovery(r.recoveryCodes); setSetup(null); setCode(''); void client.invalidateQueries({ queryKey: ['auth', 'totp'] }); },
  });
  const disable = useMutation({
    mutationFn: () => api('/auth/totp/disable', { method: 'POST', body: JSON.stringify({ code }) }),
    onSuccess: () => { setCode(''); void client.invalidateQueries({ queryKey: ['auth', 'totp'] }); },
  });
  if (status.isError && !status.data) return <Unavailable reason="Two-factor settings cannot be loaded right now." onRetry={() => void status.refetch()} busy={status.isFetching} />;
  if (!status.data) return <Skeleton className="h-[72px] w-full" />;
  return (
    <div className="flex flex-col items-start gap-2.5">
      <Line title="Two-factor authentication" text={status.data.enabled ? 'A code from your authenticator app is asked after the password, Google or phone.' : 'An authenticator app can ask for a second step after you sign in.'}>
        {status.data.enabled ? <Tag tone="accent">On</Tag> : <Button variant="outline" disabled={begin.isPending} onClick={() => begin.mutate()}>Turn on</Button>}
      </Line>
      {begin.isError && <p role="alert" className="text-down-text">{said(begin.error)}</p>}
      {setup && (
        <form className="flex w-full max-w-[420px] flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (code && !confirm.isPending) confirm.mutate(); }}>
          <p className="text-[13px]">Add this secret to your authenticator app, then type the code it shows.</p>
          <p className="break-all font-mono text-[13px]" data-testid="totp-secret">{setup.secret}</p>
          <p className="break-all text-[12px] text-muted">{setup.uri}</p>
          <Field label="Code from the app">{(c) => <TextInput {...c} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />}</Field>
          <Button type="submit" disabled={code.length !== 6 || confirm.isPending}>{confirm.isPending ? 'Checking…' : 'Confirm'}</Button>
          {confirm.isError && <p role="alert" className="text-down-text">{said(confirm.error)}</p>}
        </form>
      )}
      {recovery && <div className="text-[13px]"><p>Keep these recovery codes. Each works once if the app is lost.</p><ul className="pt-1 font-mono">{recovery.map((c) => <li key={c}>{c}</li>)}</ul></div>}
      {status.data.enabled && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (code && !disable.isPending) disable.mutate(); }}>
          <Field label="Code to turn it off">{(c) => <TextInput {...c} autoComplete="one-time-code" maxLength={32} value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
          <Button type="submit" variant="danger" disabled={!code || disable.isPending}>Turn off</Button>
          {disable.isError && <p role="alert" className="text-down-text">{said(disable.error)}</p>}
        </form>
      )}
    </div>
  );
}

function DeleteAccount() {
  const user = useSessionStore((s) => s.user);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [asking, setAsking] = useState(false);
  const go = useMutation({
    mutationFn: () => api('/auth/account/delete', { method: 'POST', body: JSON.stringify({ confirmEmail: email, ...(password ? { password } : {}), ...(totp ? { totp } : {}) }) }),
    onSuccess: () => { window.location.assign('/'); },
  });
  return (
    <div className="flex flex-col items-start gap-2">
      <p>Closing the account removes your paper book, journal, lessons and sign-in. Security logs stay, without your name on them. Take your data first.</p>
      <Field label="Email of this account">{(c) => <TextInput {...c} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={user?.email ?? ''} />}</Field>
      <Field label="Password, if this account has one">{(c) => <TextInput {...c} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
      <Field label="Two-factor code, if it is on">{(c) => <TextInput {...c} autoComplete="one-time-code" value={totp} onChange={(e) => setTotp(e.target.value)} />}</Field>
      <Button variant="danger" disabled={!email} onClick={() => setAsking(true)}>Delete account</Button>
      <ConfirmAction open={asking} title="Delete this account?" effect="This cannot be undone. The paper book, journal and lessons of this account go with it." action="Delete account" stay="Keep the account" typeToConfirm={user?.email} busy={go.isPending} error={go.isError ? said(go.error) : null} onConfirm={() => go.mutate()} onClose={() => { go.reset(); setAsking(false); }} />
    </div>
  );
}

// ------------------------------------------------------------------- privacy

const FILES = [
  { id: 'orders', label: 'Orders (CSV)', columns: ['placedAt', 'symbol', 'side', 'type', 'productType', 'validity', 'status', 'quantity', 'filledQuantity', 'price', 'triggerPrice', 'avgFillPrice', 'charges', 'rejectReason'], load: async () => (await fetchOrders()).map((o) => ({ ...o, symbol: o.symbol ?? o.instrument?.symbol ?? o.instrumentId })) },
  { id: 'fills', label: 'Fills (CSV)', columns: ['executedAt', 'symbol', 'side', 'quantity', 'fillPrice', 'charges', 'realizedPnl', 'orderId'], load: async () => (await fetchTrades()).map((t) => ({ ...t, symbol: t.instrument?.symbol ?? t.instrumentId })) },
  { id: 'positions', label: 'Positions (CSV)', columns: ['symbol', 'productType', 'quantity', 'avgPrice', 'currentPrice', 'priceStatus', 'unrealizedPnl', 'realizedPnl', 'dailyPnl', 'positionValue', 'marginUsed', 'positionStatus'], load: async () => (await fetchPositions()).map((p) => ({ ...p })) },
  { id: 'holdings', label: 'Holdings (CSV)', columns: ['symbol', 'quantity', 'avgCost', 'ltp', 'priceStatus', 'currentValue', 'investedValue', 'overallPnl', 'overallPnlPct'], load: async () => (await fetchHoldings()).map((h) => ({ ...h })) },
] as const;

export function Privacy() {
  // Opens the part the address names, once the page is there.
  useEffect(() => { document.getElementById(window.location.hash.slice(1))?.scrollIntoView(); }, []);
  const { p, update, busy } = useChoices('privacy');
  const file = useMutation({
    mutationFn: async (id: string) => {
      if (id === 'all') { downloadFile(`startova-account-${todayStamp()}.json`, JSON.stringify(await buildAccountExport(), null, 2), 'application/json'); return 'Your file is ready.'; }
      const f = FILES.find((x) => x.id === id)!;
      const rows = await f.load();
      if (rows.length === 0) return 'There is nothing in this list yet, so no file was made.';
      downloadFile(`startova-${f.id}-${todayStamp()}.csv`, toCsv(rows as Array<Record<string, unknown>>, [...f.columns]), 'text/csv;charset=utf-8');
      return 'Your file is ready.';
    },
  });
  return (
    <SettingsPage title="Privacy" lead="What StartOva holds, what you can take, and how to close the account." needs="see what is stored">
      <Unread />
      <Section title="Product analytics" actions={<Saved part="privacy" />}><Toggle label="Send anonymous usage" hint="Shows which parts get used. Server security logs are kept either way." checked={p.productAnalytics} disabled={busy} onChange={(productAnalytics) => void update('privacy', { productAnalytics })} /></Section>
      <Section title="What is stored">
        <KeyValue items={[['Identity', 'Email, linked Google or phone. Passwords only as hashes.'], ['Activity', 'Paper orders, positions, lessons, messages, alerts'], ['Security', 'Sign-ins and password changes, with address'], ['Broker', 'Access token, never shown']].map(([label, text]) => ({ label, value: <span className="font-normal">{text}</span> }))} />
        <p className="pt-2 text-[12px] text-muted">In full: <UiLink href="/settings/legal/privacy-policy" className="text-accent hover:underline">Privacy Policy</UiLink> and <UiLink href="/settings/legal/data-policy" className="text-accent hover:underline">Data Policy</UiLink>.</p>
      </Section>
      <Section title="Take your data" id="export">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={file.isPending} onClick={() => file.mutate('all')}>Download everything (JSON)</Button>
          {FILES.map((f) => <Button key={f.id} variant="outline" disabled={file.isPending} onClick={() => file.mutate(f.id)}>{f.label}</Button>)}
        </div>
        <p role={file.isError ? 'alert' : 'status'} className={file.isError ? 'pt-2 text-down-text' : 'pt-2 text-[13px]'}>{file.isPending ? 'Making the file…' : file.isError ? 'The file could not be made. Try again.' : file.data}</p>
        <p className="text-[12px] text-muted">This is your account data, not server logs or the agents&apos; memory.</p>
      </Section>
      <Section title="Delete account" id="delete"><DeleteAccount /></Section>
    </SettingsPage>
  );
}

// -------------------------------------------------------------- integrations

interface Links { password: boolean; google: boolean; phone: string | null }
function useLinks() {
  return useQuery({ queryKey: ['auth', 'links'], queryFn: () => api('/auth/links') as Promise<Links>, enabled: useSignedIn() });
}
interface Dhan { connected: boolean; brokerClientName?: string | null; brokerClientId?: string | null; expiresAt?: string | null; expired?: boolean }
type Asked = 'add-google' | 'drop-google' | 'add-phone' | 'drop-phone';

export function Integrations() {
  const signedIn = useSignedIn();
  const back = useSearchParams().get('link');
  const client = useQueryClient();
  const links = useLinks();
  const methods = useQuery({ queryKey: ['auth', 'methods'], queryFn: () => api('/auth/methods') as Promise<{ google: boolean; phone: boolean }> });
  const dhan = useQuery({ queryKey: ['broker', 'dhan'], queryFn: () => api('/broker/dhan/status') as Promise<Dhan>, enabled: signedIn });
  const [asked, setAsked] = useState<Asked | null>(null);
  const broker = useMutation({
    mutationFn: async (what: 'connect' | 'disconnect') => {
      if (what === 'disconnect') return void (await api('/broker/dhan/credential', { method: 'DELETE' }));
      const { loginUrl } = (await api('/broker/dhan/connect')) as { loginUrl?: string };
      if (!loginUrl) throw new Error('no address');
      window.location.assign(loginUrl);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: ['broker', 'dhan'] }),
  });
  const d = dhan.data;
  const l = links.data;
  return (
    <SettingsPage title="Integrations" lead="Services connected to your account." needs="see your connections">
      {back === 'google' && <p role="status" className="text-up-text">Google is linked. You can sign in with it now.</p>}
      {back === 'failed' && <p role="alert" className="text-down-text">Google was not linked. It may belong to another StartOva account, or the page of Google was closed.</p>}
      <div>
        <Line title="Dhan" text={!d ? (dhan.isError ? 'The connection cannot be read right now.' : 'Reading…') : d.connected ? `${d.brokerClientName || d.brokerClientId || 'Connected'}${d.expired ? '. The connection has ended, connect again.' : d.expiresAt ? `, until ${when(d.expiresAt)}` : ''}` : 'Live market data. StartOva never places an order with it.'}>
          {d && <span className="flex gap-2"><Button variant="outline" disabled={broker.isPending} onClick={() => broker.mutate('connect')}>{d.connected ? 'Connect again' : 'Connect'}</Button>{d.connected && <Button variant="danger" disabled={broker.isPending} onClick={() => broker.mutate('disconnect')}>Disconnect</Button>}</span>}
        </Line>
        {broker.isError && <p role="alert" className="py-2 text-[13px] text-down-text">{said(broker.error)}</p>}
        {links.isError && !l ? <Unavailable className="py-3" reason="Your ways to sign in cannot be read right now." onRetry={() => void links.refetch()} busy={links.isFetching} /> : (
          <>
            <Line title="Google" text="Used to sign in">{!l ? <Skeleton className="h-8 w-16" /> : l.google ? <Button variant="outline" onClick={() => setAsked('drop-google')}>Unlink</Button> : methods.data?.google ? <Button variant="outline" onClick={() => setAsked('add-google')}>Link</Button> : <Tag>Not available</Tag>}</Line>
            <Line title="Phone number" text={l?.phone ?? 'For one-time sign-in codes'}>{!l ? <Skeleton className="h-8 w-16" /> : l.phone ? <Button variant="outline" onClick={() => setAsked('drop-phone')}>Remove</Button> : methods.data?.phone ? <Button variant="outline" onClick={() => setAsked('add-phone')}>Add</Button> : <Tag>Not available</Tag>}</Line>
          </>
        )}
      </div>
      <p className="text-[12px] text-muted">Market prices in StartOva come from its own feed and work without a broker.</p>
      {asked && l && <LinkWindow asked={asked} withPassword={l.password} onClose={() => setAsked(null)} onDone={(now) => { client.setQueryData(['auth', 'links'], now); setAsked(null); }} />}
    </SettingsPage>
  );
}

const TITLES: Record<Asked, string> = { 'add-google': 'Link Google', 'drop-google': 'Unlink Google?', 'add-phone': 'Add a phone number', 'drop-phone': 'Remove your phone number?' };

function LinkWindow({ asked, withPassword, onClose, onDone }: { asked: Asked; withPassword: boolean; onClose: () => void; onDone: (now: Links) => void }) {
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('+91');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const number = phone.replace(/[\s-]/g, '');
  const go = useMutation({
    mutationFn: async () => {
      const send = (path: string, method: string, body: object = {}) => api(path, { method, body: JSON.stringify({ ...(password ? { password } : {}), ...body }) });
      if (asked === 'add-google') { const { url } = (await send('/auth/links/google', 'POST')) as { url: string }; window.location.assign(url); return; }
      if (asked === 'add-phone' && !sent) { await send('/auth/links/phone/request', 'POST', { phone: number }); setSent(true); return; }
      onDone((await (asked === 'add-phone' ? send('/auth/links/phone', 'POST', { phone: number, code }) : send(`/auth/links/${asked === 'drop-google' ? 'google' : 'phone'}`, 'DELETE'))) as Links);
    },
  });
  const ready = (!withPassword || password !== '') && (asked !== 'add-phone' || (/^\+[1-9]\d{7,14}$/.test(number) && (!sent || /^\d{6}$/.test(code))));
  const removes = asked.startsWith('drop');
  const submit = (e: FormEvent) => { e.preventDefault(); if (ready && !go.isPending) go.mutate(); };
  return (
    <Dialog open title={TITLES[asked]} onClose={onClose} busy={go.isPending}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <p>{removes ? `You can no longer sign in with it. You get an email about this change.${asked === 'drop-google' ? ' If its address is the address of your StartOva account, “Continue with Google” adds it again.' : ''}` : asked === 'add-google' ? 'You go to Google to choose the account, and come back here.' : sent ? `A code was sent to ${number}.` : 'A code is sent to the number to prove it is yours.'}</p>
        {asked === 'add-phone' && !sent && <Field label="Phone number" hint="With the country code, for example +91.">{(c) => <TextInput {...c} type="tel" autoComplete="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} />}</Field>}
        {asked === 'add-phone' && sent && <Field label="Code">{(c) => <TextInput {...c} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} className="tabular-nums" />}</Field>}
        {withPassword && !sent && <Field label="Your StartOva password">{(c) => <TextInput {...c} type="password" autoComplete="current-password" maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>}
        {go.isError && <p role="alert" className="text-down-text">{said(go.error)}</p>}
        <div className="flex flex-wrap gap-2"><Button type="submit" variant={removes ? 'danger' : 'primary'} disabled={!ready || go.isPending}>{go.isPending ? 'Working…' : removes ? (asked === 'drop-google' ? 'Unlink Google' : 'Remove number') : asked === 'add-google' ? 'Go to Google' : sent ? 'Add number' : 'Send code'}</Button><button type="button" onClick={onClose} disabled={go.isPending} className={buttonClasses({ variant: 'outline' })}>Leave it</button></div>
      </form>
    </Dialog>
  );
}
