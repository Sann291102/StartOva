'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Badge, CandleLoader, buttonClasses } from '@startova/ui';
import { ApiError } from '@/lib/api';
import { useSessionStore } from '@/lib/store/sessionStore';
import { SettingsGroup } from '@/components/settings/SettingsSection';
import { AddressForm, addressSummary } from '@/components/billing/AddressForm';
import { AddCardForm } from '@/components/billing/AddCardForm';
import { ConfirmDialog } from '@/components/billing/ConfirmDialog';
import { VerifyFirst } from '@/components/billing/VerifyFirst';
import { useCatalog } from '@/lib/query/useBilling';
import {
  cardLabel,
  deleteShippingAddress,
  fetchBillingProfile,
  listCards,
  removeCard,
  saveAddress,
  setDefaultCard,
  type AddressView,
  type BillingProfile,
  type Card,
} from '@/lib/payments';

/**
 * Profile → Billing details: the billing and shipping addresses and the cards
 * Stripe keeps on file, all read from services/api (which reads Stripe). Moved
 * here from Settings → Billing (Task 2, 2026-12-22): billing belongs with the
 * subscriptions it pays for. The name and email are edited once, in the
 * identity card at the top of Profile, and plans and payments have their own
 * Profile sections, so neither is repeated here. Requires a verified email; an
 * unverified account sees why and a resend button instead of an error.
 */
function Shell({ children }: { children: ReactNode }) {
  return (
    <section id="billing" aria-labelledby="billing-heading" className="scroll-mt-20 space-y-4">
      <header>
        <h2 id="billing-heading" className="text-lg font-bold text-text">
          Billing details
        </h2>
        <p className="mt-0.5 max-w-2xl text-sm text-muted">Addresses for receipts and tax, and saved cards. Card details are held by Stripe, not StartOva.</p>
      </header>
      {children}
    </section>
  );
}

export function BillingDetails() {
  const status = useSessionStore((s) => s.status);
  const user = useSessionStore((s) => s.user);
  const catalog = useCatalog().data ?? null;
  const [profile, setProfile] = useState<BillingProfile | null>(null);
  const [cards, setCards] = useState<Card[] | null>(null);
  const [loadError, setLoadError] = useState<{ code: string | null; text: string } | null>(null);
  const [cardsError, setCardsError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<'billing' | 'shipping' | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<Card | null>(null);
  const [busy, setBusy] = useState(false);

  const loadCards = useCallback(async () => {
    setCardsError(null);
    try {
      setCards((await listCards()).cards);
    } catch (e) {
      setCards([]);
      setCardsError(e instanceof Error ? e.message : 'Could not load your cards.');
    }
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const p = await fetchBillingProfile();
      setProfile(p);
      if (p.billingEnabled) await loadCards();
      else setCards([]);
    } catch (e) {
      setLoadError({ code: e instanceof ApiError ? e.code : null, text: e instanceof Error ? e.message : 'Could not load billing.' });
    }
  }, [loadCards]);

  useEffect(() => {
    if (status === 'authenticated') void load();
  }, [status, load]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('card') === 'added') setNotice('Card saved.');
  }, []);

  if (status !== 'authenticated') {
    return (
      <Shell>
        <p className="text-sm text-muted">Sign in to manage billing.</p>
      </Shell>
    );
  }

  if (loadError?.code === 'EMAIL_NOT_VERIFIED') {
    return (
      <Shell>
        <VerifyFirst email={user?.email ?? ''} />
      </Shell>
    );
  }

  const busyWrap = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      {catalog?.mode === 'test' && catalog.billingEnabled && (
        <p className="rounded-lg border border-amber/40 bg-amber-bg px-3 py-2 text-xs text-amber">
          Test mode: no real money moves. Use Stripe test cards such as 4242 4242 4242 4242.
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-up/40 px-3 py-2 text-xs text-up">
          {notice}
        </p>
      )}
      {loadError && (
        <p role="alert" className="rounded-lg border border-down/40 px-3 py-2 text-xs text-down">
          {loadError.text}
        </p>
      )}
      {!profile && !loadError && (
        <div className="flex items-center gap-2 text-sm text-muted" role="status">
          <CandleLoader size="sm" decorative /> Loading billing…
        </div>
      )}

      {profile && (
        <>
          <SettingsGroup
            title="Billing address"
            subtitle="Used for receipts and to calculate sales tax."
            actions={
              editing !== 'billing' && (
                <button className={buttonClasses({ size: 'sm', variant: 'ghost' })} onClick={() => setEditing('billing')}>
                  {profile.billingAddress ? 'Edit' : 'Add'}
                </button>
              )
            }
          >
            {editing === 'billing' ? (
              <AddressForm
                kind="billing"
                initial={profile.billingAddress}
                onCancel={() => setEditing(null)}
                onSave={async (a) => {
                  const saved = await saveAddress('billing', a);
                  setProfile({ ...profile, billingAddress: saved });
                  setEditing(null);
                  setNotice(saved.stripeSync.status === 'pending' ? 'Address saved. Sending it to the payment provider…' : 'Billing address saved.');
                }}
              />
            ) : (
              <AddressBlock address={profile.billingAddress} empty="No billing address yet. Add one before checkout." />
            )}
          </SettingsGroup>

          <SettingsGroup
            title="Shipping address"
            subtitle="Optional. StartOva sells digital access only, so nothing is shipped."
            actions={
              editing !== 'shipping' && (
                <div className="flex gap-1">
                  {profile.shippingAddress && (
                    <button
                      className={buttonClasses({ size: 'sm', variant: 'ghost' })}
                      onClick={() =>
                        busyWrap(async () => {
                          await deleteShippingAddress();
                          setProfile({ ...profile, shippingAddress: null });
                        })
                      }
                    >
                      Remove
                    </button>
                  )}
                  <button className={buttonClasses({ size: 'sm', variant: 'ghost' })} onClick={() => setEditing('shipping')}>
                    {profile.shippingAddress ? 'Edit' : 'Add'}
                  </button>
                </div>
              )
            }
          >
            {editing === 'shipping' ? (
              <AddressForm
                kind="shipping"
                initial={profile.shippingAddress ?? profile.billingAddress}
                onCancel={() => setEditing(null)}
                onSave={async (a) => {
                  const saved = await saveAddress('shipping', a);
                  setProfile({ ...profile, shippingAddress: saved });
                  setEditing(null);
                }}
              />
            ) : (
              <AddressBlock address={profile.shippingAddress} empty="None on file." />
            )}
          </SettingsGroup>

          <SettingsGroup
            title="Saved cards"
            subtitle="Cards Stripe keeps on file for your subscriptions and future purchases."
            actions={
              profile.billingEnabled && !adding && (
                <button className={buttonClasses({ size: 'sm', variant: 'outline' })} onClick={() => setAdding(true)}>
                  Add card
                </button>
              )
            }
          >
            {!profile.billingEnabled ? (
              <p className="text-sm text-muted">Payments are not enabled on this server yet.</p>
            ) : (
              <div className="space-y-3">
                {cardsError && (
                  <p role="alert" className="text-sm text-down">
                    {cardsError}
                  </p>
                )}
                {cards === null ? (
                  <div className="flex items-center gap-2 text-sm text-muted" role="status">
                    <CandleLoader size="sm" decorative /> Loading cards…
                  </div>
                ) : cards.length === 0 && !adding ? (
                  <p className="text-sm text-muted">No saved cards.</p>
                ) : (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {cards.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                        <div className="text-sm">
                          <span className="font-semibold text-text">{cardLabel(c)}</span>
                          <span className="ml-2 text-xs text-faint">
                            expires {String(c.expMonth).padStart(2, '0')}/{c.expYear}
                          </span>
                          {c.isDefault && (
                            <Badge tone="brand" className="ml-2">
                              Default
                            </Badge>
                          )}
                          {c.expired && (
                            <Badge tone="negative" className="ml-2">
                              Expired
                            </Badge>
                          )}
                        </div>
                        <div className="flex gap-1">
                          {!c.isDefault && (
                            <button
                              disabled={busy}
                              className={buttonClasses({ size: 'sm', variant: 'ghost' })}
                              onClick={() =>
                                busyWrap(async () => {
                                  try {
                                    setCards((await setDefaultCard(c.id)).cards);
                                    setNotice(`${cardLabel(c)} is now your default card.`);
                                  } catch (e) {
                                    setCardsError(e instanceof Error ? e.message : 'Could not change the default card.');
                                  }
                                })
                              }
                            >
                              Make default
                            </button>
                          )}
                          <button
                            disabled={busy}
                            aria-label={`Remove ${cardLabel(c)}`}
                            className={buttonClasses({ size: 'sm', variant: 'ghost', className: 'text-down' })}
                            onClick={() => setConfirmRemove(c)}
                          >
                            Remove
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {adding && catalog?.publishableKey && (
                  <div className="rounded-lg border border-border2 p-3">
                    <AddCardForm
                      publishableKey={catalog.publishableKey}
                      billing={profile.billingAddress}
                      email={profile.email}
                      onCancel={() => setAdding(false)}
                      onDone={async () => {
                        setAdding(false);
                        setNotice('Card saved.');
                        await loadCards();
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </SettingsGroup>

        </>
      )}

      <ConfirmDialog
        open={confirmRemove !== null}
        title="Remove this card?"
        body={
          confirmRemove ? (
            <>
              {cardLabel(confirmRemove)} will be removed from your account and can no longer be charged. You can add it again later.
            </>
          ) : null
        }
        confirmLabel="Remove card"
        busy={busy}
        onCancel={() => setConfirmRemove(null)}
        onConfirm={() =>
          busyWrap(async () => {
            const c = confirmRemove!;
            try {
              setCards((await removeCard(c.id)).cards);
              setNotice(`${cardLabel(c)} removed.`);
            } catch (e) {
              setCardsError(e instanceof Error ? e.message : 'Could not remove the card.');
            } finally {
              setConfirmRemove(null);
            }
          })
        }
      />
    </Shell>
  );
}

function AddressBlock({ address, empty }: { address: AddressView | null; empty: string }) {
  if (!address) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <div className="text-sm">
      <p className="font-semibold text-text">{address.name}</p>
      <p className="text-muted">{addressSummary(address)}</p>
      {address.phone && <p className="text-muted">{address.phone}</p>}
      {address.stripeSync.status === 'pending' && (
        <p className="mt-1 text-xs text-amber" role="status">
          {address.stripeSync.message ?? 'Not yet saved to the payment provider. Retrying automatically.'}
        </p>
      )}
    </div>
  );
}
