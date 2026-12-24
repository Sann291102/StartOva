'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { Button, KeyValue, PageHeader, Section, Skeleton, Tag, TextInput, UiLink, Unavailable, buttonClasses, cn } from '@startova/ui';
import { ApiError } from '@/lib/api';
import { cardLabel, createCheckout, fetchBillingProfile, fetchQuote, getStripe, listCards, money, newAttemptKey, saveAddress, type BillingProfile, type Card, type CatalogItem, type CheckoutSession, type Quote } from '@/lib/payments';
import { useCatalog } from '@/lib/query/useBilling';
import { useSessionStore } from '@/lib/store/sessionStore';
import { AddressForm, StripeFrame, VerifyFirst, addressText } from './Forms';

/**
 * The page `/checkout` (board "Checkout"): plan, address, sum, payment. The sum
 * and the tax are the server's, a payment counts only with Stripe's signed message,
 * and one attempt has one key, so a second press cannot charge twice.
 */
export function Checkout() {
  const router = useRouter();
  const params = useSearchParams();
  const status = useSessionStore((s) => s.status);
  const user = useSessionStore((s) => s.user);
  const catalogQuery = useCatalog();
  const catalog = catalogQuery.data ?? null;

  const [itemId, setItemId] = useState<string | null>(params.get('item'));
  const [profile, setProfile] = useState<BillingProfile | null>(null);
  const [profileError, setProfileError] = useState<{ code: string | null; text: string } | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [payWith, setPayWith] = useState('new');
  const [saveCard, setSaveCard] = useState(false);
  const [promo, setPromo] = useState('');
  const [applied, setApplied] = useState<string | undefined>(undefined);
  const [session, setSession] = useState<CheckoutSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const attempt = useRef(newAttemptKey());

  const item: CatalogItem | null = useMemo(() => catalog?.items.find((i) => i.id === itemId) ?? null, [catalog, itemId]);
  const address = profile?.billingAddress ?? null;

  const load = useCallback(() => {
    setProfileError(null);
    fetchBillingProfile()
      .then((p) => {
        setProfile(p);
        if (!p.billingEnabled) return;
        listCards().then((r) => {
          setCards(r.cards);
          const own = r.cards.find((c) => c.isDefault && !c.expired);
          if (own) setPayWith(own.id);
        }).catch(() => setCards([]));
      })
      .catch((e) => setProfileError({ code: e instanceof ApiError ? e.code : null, text: e instanceof Error ? e.message : 'Your billing details could not be loaded.' }));
  }, []);
  useEffect(() => { if (status === 'authenticated') load(); }, [status, load]);

  useEffect(() => {
    if (!item || !address || !catalog?.billingEnabled) { setQuote(null); return; }
    let live = true;
    setQuoteError(null);
    setQuote(null);
    fetchQuote(item.id, applied).then((q) => live && setQuote(q)).catch((e) => live && setQuoteError(e instanceof Error ? e.message : 'The total could not be worked out.'));
    return () => { live = false; };
  }, [item, address, catalog?.billingEnabled, applied]);

  // Another plan, address, code or card is another attempt.
  useEffect(() => { attempt.current = newAttemptKey(); setSession(null); setError(null); }, [itemId, payWith, saveCard, applied, address]);

  const choose = (id: string) => { setItemId(id); router.replace(`/checkout?item=${encodeURIComponent(id)}`, { scroll: false }); };
  const pressed = useRef(false);
  async function begin() {
    if (!item || pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError(null);
    try {
      const s = await createCheckout({ itemId: item.id, idempotencyKey: attempt.current, savePaymentMethod: item.kind === 'one_time' ? saveCard : undefined, paymentMethodId: payWith !== 'new' ? payWith : undefined, promotionCode: applied });
      setSession(s);
      if (payWith !== 'new') {
        const stripe = await getStripe(s.publishableKey!);
        if (!stripe || !s.clientSecret) throw new Error('Stripe could not be loaded. Nothing was charged.');
        const result = await stripe.confirmCardPayment(s.clientSecret, { payment_method: payWith });
        router.push(`/checkout/orders/${s.orderId}${result.error ? `?error=${encodeURIComponent(result.error.message ?? 'The payment failed.')}` : ''}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The payment could not be started. Nothing was charged.');
    } finally {
      pressed.current = false;
      setBusy(false);
    }
  }

  const off = catalog && !catalog.billingEnabled;
  const page = (children: ReactNode) => (
    <div className="px-5 pb-10 text-[14px] text-text max-[760px]:px-4 max-[760px]:pb-24">
      <PageHeader title="Checkout" context={off ? (catalog.notice ?? 'Payments are not enabled yet. No account can be charged.') : undefined} />
      {children}
    </div>
  );
  if (status === 'unauthenticated') return page(<div><p className="pb-3">Sign in to buy a plan.</p><UiLink href="/login?next=%2Fcheckout" className={buttonClasses()}>Sign in</UiLink></div>);
  if (profileError?.code === 'EMAIL_NOT_VERIFIED') return page(<VerifyFirst email={user?.email ?? ''} />);

  const save = async (a: Parameters<typeof saveAddress>[1]) => { const saved = await saveAddress('billing', a); setProfile((p) => p && { ...p, billingAddress: saved }); setEditing(false); };
  return page(
    <>
      {catalog?.mode === 'test' && catalog.billingEnabled && <p className="mb-4 rounded-control bg-amber-bg px-3 py-2.5 text-[13px] text-amber">Test mode: no real money moves. Use the Stripe test card 4242 4242 4242 4242, any later expiry and any CVC.</p>}
      <div className="grid items-start gap-x-8 gap-y-6 min-[1000px]:grid-cols-[minmax(0,1fr)_330px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Section title="1. Choose a plan" divider={false}>
            {catalogQuery.isError && !catalog ? <Unavailable reason="The plans cannot be loaded right now." onRetry={() => void catalogQuery.refetch()} busy={catalogQuery.isFetching} /> : !catalog ? <Skeleton className="h-[260px] w-full" /> : (
              <fieldset>
                <legend className="sr-only">Plan</legend>
                {catalog.items.map((i) => (
                  <label key={i.id} className="flex min-h-[58px] cursor-pointer items-center gap-3.5 border-b border-border py-2 hover:bg-hover">
                    <input type="radio" name="plan" value={i.id} checked={i.id === itemId} onChange={() => choose(i.id)} className="ml-1 h-[18px] w-[18px] shrink-0 accent-[var(--fill)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" />
                    <span className="min-w-0 flex-1"><b className="block font-semibold">{i.label}</b><span className="text-[12px] text-muted">{i.kind === 'recurring' ? 'Renews. Cancel any time.' : `${i.days === 1 ? '24 hours' : `${i.days} days`}, paid once`}</span></span>
                    <span className="text-right font-semibold tabular-nums">{i.priceLabel}{i.localPrices.map((l) => <span key={l.country} className="block text-[12px] font-normal text-muted">{l.label} in {l.country === 'IN' ? 'India' : l.country}</span>)}</span>
                  </label>
                ))}
                <p className="pt-2 text-[12px] text-muted">{catalog.taxNote}</p>
              </fieldset>
            )}
          </Section>
          <Section title="2. Billing address" meta="Used to work out tax" actions={address && !editing && <Button variant="outline" onClick={() => setEditing(true)}>Change</Button>}>
            {profileError ? <Unavailable reason={profileError.text} onRetry={load} /> : !profile ? <Skeleton className="h-[120px] w-full" /> : address && !editing ? <p><b className="block font-semibold">{address.name}</b><span className="text-muted">{addressText(address)}</span></p> : (
              <AddressForm key={address?.updatedAt ?? 'new'} kind="billing" initial={address} submitLabel="Save and work out tax" onSave={save} onCancel={address ? () => setEditing(false) : undefined} />
            )}
          </Section>
        </div>
        <section aria-labelledby="summary" className="flex flex-col gap-3 rounded-card border border-border bg-card p-[18px]">
          <h2 id="summary" className="text-[14px] font-semibold">3. Summary</h2>
          {!item ? <p className="text-[13px] text-muted">Choose a plan to see the total.</p> : quote ? <Sums quote={quote} /> : quoteError ? <p role="alert" className="text-[13px] text-down-text">{quoteError}</p> : catalog?.billingEnabled && address ? <Skeleton className="h-[96px] w-full" /> : (
            <KeyValue items={[{ label: item.label, value: item.priceLabel }, { label: 'Tax', value: address ? 'Worked out when payments open' : 'Worked out from the address' }, { label: 'Total', value: 'Shown before you pay' }]} />
          )}
          {item && catalog?.billingEnabled && address && (quote || quoteError) && (
            <form onSubmit={(e) => { e.preventDefault(); setApplied(promo.trim() || undefined); }} className="flex gap-2">
              <TextInput aria-label="Promotion code" placeholder="Promotion code" maxLength={60} value={promo} onChange={(e) => setPromo(e.target.value)} />
              <Button type="submit" variant="outline" disabled={!promo.trim() && !applied}>Apply</Button>
              {applied && <Button variant="outline" onClick={() => { setPromo(''); setApplied(undefined); }}>Clear</Button>}
            </form>
          )}
          {off ? <Button disabled>Payments are not enabled</Button> : item && quote && catalog?.publishableKey ? (
            session && payWith === 'new' ? (session.clientSecret
              ? <StripeFrame publishableKey={catalog.publishableKey} clientSecret={session.clientSecret}><PayNow session={session} profile={profile!} email={user?.email ?? ''} /></StripeFrame>
              : <p role="alert" className="text-[13px] text-down-text">The payment could not be prepared. Nothing was charged. Load the page again.</p>) : (
              <div className="flex flex-col gap-3">
                {cards.length > 0 && (
                  <fieldset className="flex flex-col">
                    <legend className="pb-1 text-[12px] text-muted">Pay with</legend>
                    {cards.map((c) => <Pick key={c.id} on={payWith === c.id} disabled={c.expired} onPick={() => setPayWith(c.id)}>{cardLabel(c)} <span className="text-[12px] text-muted">{String(c.expMonth).padStart(2, '0')}/{c.expYear}</span>{c.isDefault && <Tag className="ml-1.5">Default</Tag>}{c.expired && <Tag tone="amber" className="ml-1.5">Expired</Tag>}</Pick>)}
                    <Pick on={payWith === 'new'} onPick={() => setPayWith('new')}>A new card</Pick>
                  </fieldset>
                )}
                {item.kind === 'one_time' && payWith === 'new' && (
                  <label className="flex items-start gap-2.5 text-[13px]"><input type="checkbox" checked={saveCard} onChange={(e) => setSaveCard(e.target.checked)} className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[var(--fill)]" /><span>Save this card for later<span className="block text-[12px] text-muted">Otherwise it is used for this payment only.</span></span></label>
                )}
                {item.kind === 'recurring' && <p className="text-[12px] text-muted">Stripe keeps the card to renew this plan. You can change or remove it on your Profile.</p>}
                {error && <p role="alert" className="text-[13px] text-down-text">{error}</p>}
                <Button disabled={busy} onClick={() => void begin()}>{busy ? 'Starting…' : payWith === 'new' ? 'Go on to the card' : `Pay ${money(quote.totalMinor, quote.currency)}`}</Button>
              </div>
            )
          ) : null}
          <p className="text-[12px] text-muted">Stripe handles the card. StartOva never sees it. Paper trading and learning only, not investment advice.</p>
        </section>
      </div>
    </>,
  );
}

function Pick({ on, disabled, onPick, children }: { on: boolean; disabled?: boolean; onPick: () => void; children: ReactNode }) {
  return <label className={cn('flex min-h-[36px] items-center gap-2.5 text-[13px]', disabled && 'opacity-55')}><input type="radio" name="payWith" checked={on} disabled={disabled} onChange={onPick} className="h-[18px] w-[18px] accent-[var(--fill)]" /><span>{children}</span></label>;
}

type Sum = Pick<Quote, 'label' | 'subtotalMinor' | 'taxMinor' | 'totalMinor' | 'taxLines' | 'taxNote' | 'currency'> & { discountMinor?: number; promotionCode?: string | null };
/** The server's sum, line by line. */
export function Sums({ quote: q, paid }: { quote: Sum; paid?: boolean }) {
  const discount = q.discountMinor ?? 0;
  return (
    <div>
      <KeyValue items={[
        { label: q.label, value: money(q.subtotalMinor, q.currency) },
        ...(discount > 0 ? [{ label: `Discount${q.promotionCode ? ` (${q.promotionCode})` : ''}`, value: `−${money(discount, q.currency)}` }] : []),
        ...q.taxLines.filter((t) => t.amountMinor > 0).map((t) => ({ label: `${t.label}${t.ratePercent ? ` (${Number(t.ratePercent)}%)` : ''}`, value: money(t.amountMinor, q.currency) })),
        ...(!q.taxLines.some((t) => t.amountMinor > 0) ? [{ label: 'Tax', value: money(q.taxMinor, q.currency) }] : []),
        { label: <b className="text-text">{paid ? 'Total' : 'Total today'}</b>, value: <span className="text-[16px]">{money(q.totalMinor, q.currency)}</span> },
      ]} />
      {q.taxNote && <p className="pt-1.5 text-[12px] text-muted">{q.taxNote}</p>}
    </div>
  );
}

function PayNow({ session, profile, email }: { session: CheckoutSession; profile: BillingProfile; email: string }) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const b = profile.billingAddress!;
  async function pay(e: FormEvent) {
    e.preventDefault();
    if (!stripe || !elements || busy) return;
    setBusy(true);
    setError(null);
    const { error: refused } = await stripe.confirmPayment({
      elements,
      confirmParams: {
        // When the bank asks for another step, it comes back here.
        return_url: `${window.location.origin}/checkout/orders/${session.orderId}`,
        payment_method_data: { billing_details: { name: b.name, email, phone: b.phone || '', address: { line1: b.line1, line2: b.line2 || '', city: b.city, state: b.state || '', postal_code: b.postalCode, country: b.country } } },
      },
      redirect: 'if_required',
    });
    if (refused) {
      setBusy(false);
      return setError(refused.message ?? 'The payment did not go through. Nothing was charged.');
    }
    router.push(`/checkout/orders/${session.orderId}`);
  }
  return (
    <form onSubmit={(e) => void pay(e)} aria-label="Card payment" className="flex flex-col gap-3">
      <PaymentElement options={{ layout: 'tabs', fields: { billingDetails: { address: 'never', name: 'never', email: 'never', phone: 'never' } } }} />
      {error && <p role="alert" className="text-[13px] text-down-text">{error}</p>}
      <Button type="submit" disabled={!stripe || busy}>{busy ? 'Paying…' : `Pay ${money(session.totalMinor, session.currency)}`}</Button>
    </form>
  );
}
