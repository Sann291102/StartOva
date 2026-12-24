'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button, ConfirmAction, Dialog, Skeleton, Tag, Unavailable } from '@startova/ui';
import { AddCard, AddressForm, VerifyFirst, addressText } from '@/components/billing/new/Forms';
import { ApiError } from '@/lib/api';
import { cardLabel, deleteShippingAddress, fetchBillingProfile, listCards, removeCard, saveAddress, setDefaultCard, type AddressView, type BillingProfile, type Card } from '@/lib/payments';
import { useCatalog } from '@/lib/query/useBilling';
import { useSessionStore } from '@/lib/store/sessionStore';

const said = (e: unknown) => (e instanceof Error && e.message ? e.message : 'It did not work. Try again.');
const Part = ({ title, about, children }: { title: string; about: string; children: ReactNode }) => <div className="flex min-w-0 flex-col items-start gap-1.5"><div><h3 className="font-semibold">{title}</h3><p className="text-[12px] text-muted">{about}</p></div>{children}</div>;

/** Addresses and saved cards (boards "Profile" and "Dialogs-Billing"). Stripe holds the cards; StartOva has the brand, last digits and expiry. */
export function Billing() {
  const user = useSessionStore((s) => s.user);
  const catalog = useCatalog().data ?? null;
  const [profile, setProfile] = useState<BillingProfile | null>(null);
  const [cards, setCards] = useState<Card[] | null>(null);
  const [fault, setFault] = useState<{ code: string | null; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<'billing' | 'shipping' | 'card' | null>(null);
  const [removing, setRemoving] = useState<Card | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setFault(null);
    try {
      const p = await fetchBillingProfile();
      setProfile(p);
      setCards(p.billingEnabled ? (await listCards().catch((e) => { setError(said(e)); return { cards: [] }; })).cards : []);
    } catch (e) {
      setFault({ code: e instanceof ApiError ? e.code : null, text: said(e) });
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Back from Stripe after the bank asked for another step.
  useEffect(() => { if (new URLSearchParams(window.location.search).get('card') === 'added') setNotice('Card saved.'); }, []);

  async function act(job: () => Promise<unknown>, done?: string): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try { await job(); setNotice(done ?? null); return true; } catch (e) { setError(said(e)); return false; } finally { setBusy(false); }
  }
  const note = notice && <p role="status" className="pb-2.5 text-[13px] text-up-text">{notice}</p>;
  if (fault?.code === 'EMAIL_NOT_VERIFIED') return <VerifyFirst email={user?.email ?? ''} />;
  if (fault) return <>{note}<Unavailable reason={fault.text} onRetry={() => void load()} /></>;
  if (!profile) return <>{note}<Skeleton className="h-[120px] w-full" /></>;

  const block = (a: AddressView | null, none: string) => (a ? <div><p>{a.name}, {addressText(a)}</p>{a.stripeSync.status === 'pending' && <p className="text-[12px] text-amber">{a.stripeSync.message ?? 'Not yet sent to Stripe. It is tried again by itself.'}</p>}</div> : <p>{none}</p>);
  const kind = open === 'billing' || open === 'shipping' ? open : null;
  return (
    <>
      {catalog?.mode === 'test' && catalog.billingEnabled && <p className="mb-3 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">Test mode: no real money moves. Use the Stripe test card 4242 4242 4242 4242.</p>}
      {note}
      {error && !removing && <p role="alert" className="pb-2.5 text-[13px] text-down-text">{error}</p>}
      <div className="grid gap-x-8 gap-y-5 min-[760px]:grid-cols-3">
        <Part title="Billing address" about="For receipts and tax.">{block(profile.billingAddress, 'None yet. Add one before checkout.')}<Button variant="outline" aria-label={`${profile.billingAddress ? 'Edit' : 'Add'} billing address`} onClick={() => setOpen('billing')}>{profile.billingAddress ? 'Edit' : 'Add'}</Button></Part>
        <Part title="Shipping address" about="Optional. Nothing is shipped.">{block(profile.shippingAddress, 'None on file.')}<span className="flex gap-2"><Button variant="outline" aria-label={`${profile.shippingAddress ? 'Edit' : 'Add'} shipping address`} onClick={() => setOpen('shipping')}>{profile.shippingAddress ? 'Edit' : 'Add'}</Button>{profile.shippingAddress && <Button variant="outline" disabled={busy} aria-label="Remove shipping address" onClick={() => void act(async () => { await deleteShippingAddress(); setProfile({ ...profile, shippingAddress: null }); }, 'Shipping address removed.')}>Remove</Button>}</span></Part>
        <Part title="Saved cards" about="Held by Stripe, not StartOva.">
          {!profile.billingEnabled ? <p>Payments are not enabled yet.</p> : !cards ? <Skeleton className="h-10 w-full" /> : cards.length === 0 ? <p>No saved cards.</p> : (
            <ul className="w-full">{cards.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 border-b border-border py-2"><span className="min-w-0 flex-1">{cardLabel(c)} <span className="text-[12px] text-muted">{String(c.expMonth).padStart(2, '0')}/{c.expYear}</span>{c.isDefault && <Tag className="ml-1.5">Default</Tag>}{c.expired && <Tag tone="amber" className="ml-1.5">Expired</Tag>}</span>
                {!c.isDefault && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => setCards((await setDefaultCard(c.id)).cards), `${cardLabel(c)} is now your default card.`)}>Use by default</Button>}
                <Button size="sm" variant="danger" disabled={busy} aria-label={`Remove ${cardLabel(c)}`} onClick={() => { setError(null); setRemoving(c); }}>Remove</Button></li>
            ))}</ul>
          )}
          {profile.billingEnabled && catalog?.publishableKey && <Button variant="outline" onClick={() => setOpen('card')}>Add a card</Button>}
        </Part>
      </div>
      <Dialog open={open !== null} title={open === 'card' ? 'Add a card' : `${(kind === 'billing' ? profile.billingAddress : profile.shippingAddress) ? 'Edit' : 'Add'} ${kind} address`} onClose={() => setOpen(null)} className="w-[min(calc(100vw-24px),560px)]">
        {kind && <AddressForm kind={kind} initial={kind === 'billing' ? profile.billingAddress : (profile.shippingAddress ?? profile.billingAddress)} onCancel={() => setOpen(null)} onSave={async (a) => { const saved = await saveAddress(kind, a); setProfile({ ...profile, [kind === 'billing' ? 'billingAddress' : 'shippingAddress']: saved }); setOpen(null); setNotice(`${kind === 'billing' ? 'Billing' : 'Shipping'} address saved.`); }} />}
        {open === 'card' && catalog?.publishableKey && <AddCard publishableKey={catalog.publishableKey} billing={profile.billingAddress} email={profile.email} onCancel={() => setOpen(null)} onDone={() => { setOpen(null); setNotice('Card saved.'); void load(); }} />}
      </Dialog>
      <ConfirmAction open={removing !== null} title="Remove this card?" effect={removing ? `${cardLabel(removing)} is taken off your account and can no longer be charged. You can add it again later.` : ''} action="Remove card" stay="Keep it" busy={busy} error={error} onClose={() => setRemoving(null)} onConfirm={() => { const c = removing; if (c) void act(async () => setCards((await removeCard(c.id)).cards), `${cardLabel(c)} removed.`).then((ok) => { if (ok) setRemoving(null); }); }} />
    </>
  );
}
