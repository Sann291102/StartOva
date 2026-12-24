'use client';

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import type { Appearance } from '@stripe/stripe-js';
import { Button, Field, SelectInput, Skeleton, TextInput } from '@startova/ui';
import { ApiError, api } from '@/lib/api';
import { createSetupIntent, getStripe, type Address, type AddressView } from '@/lib/payments';

/** The forms of billing (boards "Checkout" and "Dialogs-Billing"). What they send is what they always sent. */

const COUNTRIES: ReadonlyArray<[string, string]> = [
  ['IN', 'India'], ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['SG', 'Singapore'], ['AE', 'United Arab Emirates'],
  ['DE', 'Germany'], ['FR', 'France'], ['NL', 'Netherlands'], ['IE', 'Ireland'], ['NZ', 'New Zealand'], ['JP', 'Japan'],
];
const EMPTY = { name: '', phone: '', line1: '', line2: '', city: '', state: '', postalCode: '', country: 'IN' };
type Values = typeof EMPTY;
const filled = (a: Address | AddressView | null): Values => {
  const out = { ...EMPTY };
  if (a) for (const k of Object.keys(EMPTY) as Array<keyof Values>) out[k] = a[k] ?? EMPTY[k];
  return out;
};
export const addressText = (a: Address | null | undefined) => (a ? [a.line1, a.line2, a.city, [a.state, a.postalCode].filter(Boolean).join(' '), a.country].filter(Boolean).join(', ') : '');

/** The server checks every field; what it refuses stands under that field. */
export function AddressForm({ initial, kind, onSave, onCancel, submitLabel = 'Save address' }: { initial: AddressView | Address | null; kind: 'billing' | 'shipping'; onSave: (a: Address) => Promise<unknown>; onCancel?: () => void; submitLabel?: string }) {
  const [value, setValue] = useState<Values>(() => filled(initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [other, setOther] = useState(() => !!initial?.country && !COUNTRIES.some(([c]) => c === initial.country));
  const set = (k: keyof Values, v: string) => setValue((now) => ({ ...now, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      await onSave({ ...value, country: value.country.trim().toUpperCase() });
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      setMessage(err instanceof Error ? err.message : 'The address could not be saved.');
    } finally {
      setBusy(false);
    }
  }
  const text = (k: keyof Values, label: string, auto: string, optional = false) => (
    <Field label={optional ? `${label}, optional` : label} error={errors[k]}>{(c) => <TextInput {...c} required={!optional} autoComplete={`${kind} ${auto}`} maxLength={200} value={value[k]} onChange={(e) => set(k, e.target.value)} />}</Field>
  );
  return (
    <form onSubmit={(e) => void submit(e)} aria-label={`${kind === 'billing' ? 'Billing' : 'Shipping'} address`} className="flex flex-col gap-3">
      <div className="grid items-start gap-x-4 gap-y-3 [grid-template-columns:repeat(auto-fill,minmax(min(210px,100%),1fr))]">
        {text('name', 'Name', 'name')}
        {text('phone', 'Phone', 'tel', true)}
        {text('line1', 'Address line 1', 'address-line1')}
        {text('line2', 'Address line 2', 'address-line2', true)}
        {text('city', 'City', 'address-level2')}
        {text('state', 'State', 'address-level1', !['US', 'CA', 'IN'].includes(value.country))}
        {text('postalCode', value.country === 'IN' ? 'PIN code' : value.country === 'US' ? 'ZIP code' : 'Postal code', 'postal-code')}
        <Field label="Country" error={errors.country} hint={other ? 'Two letters, for example BR.' : undefined}>
          {(c) => (other
            ? <TextInput {...c} required maxLength={2} value={value.country} onChange={(e) => set('country', e.target.value)} />
            : <SelectInput {...c} autoComplete={`${kind} country`} value={value.country} onChange={(e) => { if (e.target.value === 'other') { setOther(true); set('country', ''); } else set('country', e.target.value); }}>{COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}<option value="other">Other</option></SelectInput>)}
        </Field>
      </div>
      {message && <p role="alert" className="text-[13px] text-down-text">{message}</p>}
      <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : submitLabel}</Button>{onCancel && <Button variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>}</div>
    </form>
  );
}

/** Shown in place of billing while the address of the account is not confirmed. */
export function VerifyFirst({ email }: { email: string }) {
  const [said, setSaid] = useState<string | null>(null);
  const [local, setLocal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api('/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email }) });
      setLocal(r.devVerifyUrl ?? null);
      setSaid('The newest email from us has the link that works. You can ask for another after a minute.');
    } catch (e) {
      setSaid(e instanceof Error ? e.message : 'The link could not be sent.');
    } finally {
      setBusy(false);
    }
  }
  const url = local ? new URL(local) : null;
  return (
    <div role="alert" className="flex max-w-[520px] flex-col items-start gap-2.5">
      <h3 className="text-[17px] font-bold">Verify your email first</h3>
      <p>Billing opens after your email address is verified. We sent a link to {email || 'your address'}.</p>
      <Button disabled={busy} onClick={() => void send()}>{busy ? 'Sending…' : 'Send the link again'}</Button>
      {said && <p className="text-[13px] text-muted">{said}</p>}
      {url && <a href={url.pathname + url.search} className="text-[13px] text-accent hover:underline">No mail provider is set here: open the link</a>}
    </div>
  );
}

/** Stripe draws its fields in its own frame, so it is told the colours of the page. */
export function StripeFrame({ publishableKey, clientSecret, children }: { publishableKey: string; clientSecret: string; children: ReactNode }) {
  const stripe = useMemo(() => getStripe(publishableKey), [publishableKey]);
  const appearance = useMemo((): Appearance => {
    const css = getComputedStyle(document.documentElement);
    const token = (name: string) => css.getPropertyValue(name).trim();
    return { theme: 'stripe', variables: { colorPrimary: token('--fill'), colorBackground: token('--card'), colorText: token('--text'), colorTextSecondary: token('--muted'), colorDanger: token('--down-text'), borderRadius: '6px', fontFamily: 'inherit' } };
  }, []);
  return <Elements key={clientSecret} stripe={stripe} options={{ clientSecret, appearance }}>{children}</Elements>;
}

export function AddCard({ publishableKey, billing, email, onDone, onCancel }: { publishableKey: string; billing: Address | null; email: string; onDone: () => void; onCancel: () => void }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    createSetupIntent().then((r) => live && setSecret(r.clientSecret)).catch((e) => live && setError(e instanceof Error ? e.message : 'The card form could not be opened.'));
    return () => { live = false; };
  }, []);
  if (error) return <div className="flex flex-col items-start gap-3"><p role="alert" className="text-down-text">{error}</p><Button variant="outline" onClick={onCancel}>Close</Button></div>;
  if (!secret) return <Skeleton className="h-[120px] w-full" />;
  return <StripeFrame publishableKey={publishableKey} clientSecret={secret}><CardFields billing={billing} email={email} onDone={onDone} onCancel={onCancel} /></StripeFrame>;
}

function CardFields({ billing, email, onDone, onCancel }: { billing: Address | null; email: string; onDone: () => void; onCancel: () => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!stripe || !elements || busy) return;
    setBusy(true);
    setError(null);
    const { error: refused } = await stripe.confirmSetup({
      elements,
      confirmParams: {
        return_url: `${window.location.origin}/profile?card=added#billing`,
        payment_method_data: {
          billing_details: billing
            // Fields that are hidden must all be given: '' and not undefined.
            ? { name: billing.name, email, phone: billing.phone || '', address: { line1: billing.line1, line2: billing.line2 || '', city: billing.city, state: billing.state || '', postal_code: billing.postalCode, country: billing.country } }
            : { email },
        },
      },
      redirect: 'if_required',
    });
    setBusy(false);
    if (refused) return setError(refused.message ?? 'The card could not be saved.');
    onDone();
  }
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="Add a card" className="flex flex-col gap-3">
      <PaymentElement options={{ layout: 'tabs', fields: { billingDetails: billing ? { address: 'never', name: 'never', email: 'never', phone: 'never' } : 'auto' } }} />
      <p className="text-[12px] text-muted">Card details go to Stripe. StartOva keeps only the brand, last four digits and expiry.</p>
      {error && <p role="alert" className="text-[13px] text-down-text">{error}</p>}
      <div className="flex gap-2"><Button type="submit" disabled={!stripe || busy}>{busy ? 'Saving…' : 'Save card'}</Button><Button variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}
