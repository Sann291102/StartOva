'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageHeader, Skeleton, Tag, UiLink, buttonClasses } from '@startova/ui';
import { confirmOrder, fetchOrder, money, type Order, type OrderStatus } from '@/lib/payments';
import { useSessionStore } from '@/lib/store/sessionStore';
import { Sums } from './Checkout';

const EVERY_MS = 2000;
const UNTIL_MS = 90_000;
const OVER: readonly OrderStatus[] = ['failed', 'canceled', 'refunded', 'partially_refunded', 'disputed', 'dispute_lost'];

/** What became of a payment (board "Order-Status"). Only Stripe's signed message to the server makes it "Paid". */
export function OrderResult({ orderId }: { orderId: string }) {
  const params = useSearchParams();
  const refused = params.get('error')?.slice(0, 300) || null;
  const bankSaidNo = params.get('redirect_status') === 'failed';
  const refreshSession = useSessionStore((s) => s.init);
  const [order, setOrder] = useState<Order | null>(null);
  const [fault, setFault] = useState<string | null>(null);
  const [long, setLong] = useState(false);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const began = Date.now();
    const look = async (first: boolean) => {
      try {
        const o = first ? await confirmOrder(orderId) : await fetchOrder(orderId);
        if (!live) return;
        setOrder(o);
        if (o.status === 'paid') return void (await refreshSession());
        if (OVER.includes(o.status) || refused || bankSaidNo) return;
        if (Date.now() - began > UNTIL_MS) return setLong(true);
        timer = setTimeout(() => void look(false), EVERY_MS);
      } catch (e) {
        if (live) setFault(e instanceof Error ? e.message : 'This order could not be loaded.');
      }
    };
    void look(true);
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [orderId, refused, bankSaidNo, refreshSession]);

  return (
    <div className="px-5 pb-10 text-[14px] text-text max-[760px]:px-4 max-[760px]:pb-24">
      <PageHeader title="Order status" context={order ? `Order ${order.id.slice(0, 8)}` : undefined} />
      <div className="flex max-w-[520px] flex-col gap-4 rounded-card border border-border bg-card p-[18px]">
        {fault ? <p role="alert" className="text-down-text">{fault}</p> : !order ? <Skeleton className="h-[160px] w-full" /> : <Result order={order} refused={refused} failed={order.status === 'failed' || (order.status !== 'paid' && !OVER.includes(order.status) && (!!refused || bankSaidNo))} long={long} />}
      </div>
    </div>
  );
}

function Result({ order: o, refused, failed, long }: { order: Order; refused: string | null; failed: boolean; long: boolean }) {
  const go = (href: string, text: string, main = false) => <UiLink href={href} className={buttonClasses(main ? undefined : { variant: 'outline' })}>{text}</UiLink>;
  const file = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer" className={buttonClasses({ variant: 'outline' })}>{text}</a>;
  const plans = go('/intelligence/plans', 'See plans');
  const say: [tag: string, title: string, text: ReactNode, next?: ReactNode] =
    o.status === 'paid' ? ['Paid', "You're all set", `${o.label} is on. A receipt is on its way to your inbox.`, go(o.accessPath, 'Start using it', true)]
    : failed ? ['Failed', "The payment didn't go through", `${refused ?? o.failureReason ?? 'The card was declined.'} You were not charged.`, go(`/checkout?item=${encodeURIComponent(o.itemId)}`, 'Try again', true)]
    : o.status === 'canceled' ? ['Cancelled', 'This payment was cancelled', 'Nothing was charged.', plans]
    : o.status === 'refunded' || o.status === 'partially_refunded' ? ['Refunded', o.status === 'refunded' ? 'Refunded' : 'Partly refunded', `${money(o.refundedMinor, o.currency)} went back to your card. It can take 5 to 10 days.`]
    : o.status === 'disputed' ? ['Disputed', 'Payment disputed', 'Your bank opened a dispute. The access it bought is paused until it is decided.']
    : o.status === 'dispute_lost' ? ['Closed', 'Dispute decided for you', 'The payment was returned and the access it bought has ended.', plans]
    : long ? ['Still processing', 'Your bank is taking longer', 'You can leave. We write to you when it settles. You are not charged twice.', go('/dashboard', 'Go to Home')]
    : ['Processing', 'Confirming your payment', 'This usually takes a few seconds. Keep this page open.'];
  const [tag, title, text, next] = say;
  return (
    <>
      <div role="status" aria-live="polite" className="flex flex-col items-start gap-1.5"><Tag>{tag}</Tag><h2 className="text-[17px] font-bold">{title}</h2><p>{text}</p></div>
      <Sums quote={{ ...o, taxNote: null }} paid />
      {o.paidAt && <p className="text-[12px] text-muted">Paid {new Date(o.paidAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}</p>}
      <div className="flex flex-wrap gap-2">{next}{o.invoicePdf && file(o.invoicePdf, 'Download receipt')}{o.hostedInvoiceUrl && file(o.hostedInvoiceUrl, 'Open the invoice')}{go('/profile#payments', 'My payments')}</div>
    </>
  );
}
