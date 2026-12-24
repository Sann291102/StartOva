'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Button, PageHeader, SegmentedControl, Skeleton, Tabs, Tag, UiLink, Unavailable, buttonClasses, cn } from '@startova/ui';
import { CATEGORIES, byDay, linkOf, shortTime, tagOf } from '@/lib/alerts';
import { useAddress } from '@/lib/hooks/useAddress';
import type { NotificationItem } from '@/lib/notifications';
import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications, useRemoveNotification } from '@/lib/query/useNotifications';
import { useSessionStore } from '@/lib/store/sessionStore';

// Linked in the rail, so every page fetches this one beforehand; the second part comes when it is opened.
const MyAlerts = dynamic(() => import('./MyAlerts').then((m) => m.MyAlerts), { loading: () => <Skeleton className="mt-4 h-[200px] w-full" /> });

/** The page `/notifications` (boards "Alerts-Messages" and "Alerts-Rules"). The open part stands in the address. */
export function Alerts() {
  const [params] = useAddress();
  const status = useSessionStore((s) => s.status);
  const signedIn = status === 'authenticated';
  const mine = params.get('view') === 'alerts';
  const messages = useNotifications(signedIn);
  const readAll = useMarkAllNotificationsRead();
  const unread = messages.data?.some((n) => !n.read) ?? false;
  return (
    <div className="px-5 pb-10 text-[14px] text-text max-[760px]:px-4 max-[760px]:pb-24">
      <PageHeader title="Alerts" className="pb-1" actions={!mine && signedIn && (
        <>
          <Button variant="outline" disabled={!unread || readAll.isPending} onClick={() => readAll.mutate()}>Mark all read</Button>
          <UiLink href="/settings/notifications" className={buttonClasses({ variant: 'outline' })}>Choose what I get</UiLink>
        </>
      )} />
      <Tabs label="Alerts" current={mine ? '/notifications?view=alerts' : '/notifications'} items={[{ href: '/notifications', label: 'Messages' }, { href: '/notifications?view=alerts', label: 'My alerts' }]} />
      {status === 'unauthenticated' ? <div className="py-6"><p className="pb-3">Sign in to see your messages and alerts.</p><UiLink href="/login?next=%2Fnotifications" className={buttonClasses()}>Sign in</UiLink></div> : mine ? <MyAlerts /> : <Messages query={messages} />}
    </div>
  );
}

function Messages({ query }: { query: ReturnType<typeof useNotifications> }) {
  const [params, set] = useAddress();
  const kind = CATEGORIES.find((c) => c.value === params.get('kind'))?.value ?? 'all';
  if (query.isError && !query.data) return <Unavailable className="py-8" reason="Your messages cannot be loaded right now." onRetry={() => void query.refetch()} busy={query.isFetching} />;
  if (!query.data) return <div className="space-y-2 py-4" role="status" aria-label="Loading your messages">{[1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-[50px] w-full" />)}</div>;
  const rows = query.data.filter((n) => kind === 'all' || n.category === kind);
  return (
    <div className="pt-3">
      <SegmentedControl label="Category" value={kind} onChange={(v) => set({ kind: v === 'all' ? null : v })} options={[{ value: 'all', label: 'All' }, ...CATEGORIES]} />
      {rows.length === 0 && <p className="py-6 text-[13px] text-muted">{kind === 'all' ? 'No messages. What happens to your orders, plans and lessons appears here.' : 'No messages of this kind.'}</p>}
      {byDay(rows).map((g) => (
        <section key={g.title} aria-label={g.title} className="border-b border-border py-3 last:border-0">
          <h2 className="pb-1 text-[14px] font-semibold">{g.title}</h2>
          <ul>{g.rows.map((n) => <Message key={n.id} n={n} />)}</ul>
        </section>
      ))}
    </div>
  );
}

function Message({ n }: { n: NotificationItem }) {
  const router = useRouter();
  const read = useMarkNotificationRead();
  const remove = useRemoveNotification();
  const link = linkOf(n);
  const action = 'min-h-[24px] shrink-0 rounded-tag px-1 text-[12px] text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-55 max-[760px]:min-h-[44px]';
  const text = (
    <>
      <b className="block font-semibold">{!n.read && <span className="sr-only">New: </span>}{n.title}</b>
      <span className="block whitespace-pre-line text-[12px] text-muted">{n.body}</span>
    </>
  );
  return (
    <li className="flex min-h-[50px] items-center gap-3 border-b border-border py-1.5 text-[13px] last:border-0">
      <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', !n.read && 'bg-accent')} />
      <span className="w-[110px] shrink-0 max-[760px]:hidden"><Tag>{tagOf(n)}</Tag></span>
      {link ? (
        <a href={link} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); if (!n.read) read.mutate(n.id); router.push(link); }} className="min-w-0 flex-1 rounded-tag hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">{text}</a>
      ) : <span className="min-w-0 flex-1">{text}</span>}
      <time dateTime={n.createdAt} className="shrink-0 text-[12px] text-muted">{shortTime(n.createdAt)}</time>
      {n.read
        ? <button type="button" aria-label={`Remove ${n.title}`} disabled={remove.isPending} onClick={() => remove.mutate(n.id)} className={action}>Remove</button>
        : <button type="button" aria-label={`Mark ${n.title} read`} onClick={() => read.mutate(n.id)} className={action}>Mark read</button>}
    </li>
  );
}
