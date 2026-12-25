'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { Button, LinkProvider, Skeleton, StartOvaLogo, Tag, Unavailable, buttonClasses, cn, type LinkLike } from '@startova/ui';
import { SIGNED_OUT, admin, type Me } from '@/lib/api';
import { USED } from './pages/SignIn';
import { useRead } from './parts';
import { PLACES, ROLE_NAMES, placeOf, type Place, type Right } from './nav';

const Search = dynamic(() => import('./Search').then((m) => m.Search), { ssr: false });

const MeContext = createContext<Me | null>(null);
/** Who is here, and what they may do. For leaving out what the server would refuse, never for deciding. */
export function useMe(): Me & { may: (right: Right) => boolean } {
  const me = useContext(MeContext);
  if (!me) throw new Error('useMe outside the console frame');
  return useMemo(() => ({ ...me, may: (right: Right) => me.rights.includes(right) }), [me]);
}

export const Icon = ({ d, size = 20 }: { d: string; size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0"><path d={d} /></svg>;

const THEME = 'startova-admin-theme';
const THEMES = ['dark', 'light', 'high-contrast'] as const;
const THEME_NAMES = { dark: 'dark', light: 'light', 'high-contrast': 'high contrast' };
export function ThemeButton() {
  const [theme, setTheme] = useState<(typeof THEMES)[number]>('dark');
  useEffect(() => { const t = document.documentElement.getAttribute('data-theme'); if (THEMES.includes(t as never)) setTheme(t as (typeof THEMES)[number]); }, []);
  const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]!;
  const change = () => { document.documentElement.setAttribute('data-theme', next); try { localStorage.setItem(THEME, next); } catch { /* the choice holds until the page is closed */ } setTheme(next); };
  return <button type="button" onClick={change} aria-label={`Colours: ${THEME_NAMES[theme]}. Change to ${THEME_NAMES[next]}`} title={`Change to ${THEME_NAMES[next]}`} className={buttonClasses({ variant: 'outline', className: '!px-2.5' })}><Icon size={16} d="M12 3a9 9 0 1 0 0 18zM12 3a9 9 0 0 1 0 18" /></button>;
}

const IDLE_MS = 15 * 60_000;
/** The console locks by itself. Every open tab counts: work in one keeps the others open. */
function useIdleLock(lock: () => void) {
  useEffect(() => {
    const stored = () => { try { return Number(localStorage.getItem(USED)) || 0; } catch { return 0; } };
    // Closed and opened again after a long time is time without use as well.
    if (stored() > 0 && Date.now() - stored() > IDLE_MS) lock();
    let last = 0;
    const used = () => { const now = Date.now(); if (now - last < 5_000) return; last = now; try { localStorage.setItem(USED, String(now)); } catch { /* this tab counts alone then */ } };
    if (!(stored() > 0 && Date.now() - stored() > IDLE_MS)) used();
    const names = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    names.forEach((n) => window.addEventListener(n, used, { passive: true }));
    const look = setInterval(() => {
      if (Date.now() - Math.max(last, stored()) > IDLE_MS) lock();
    }, 10_000);
    return () => { names.forEach((n) => window.removeEventListener(n, used)); clearInterval(look); };
  }, [lock]);
}

const entry = 'flex h-10 w-full items-center gap-2.5 rounded-control px-2.5 text-[14px] hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent';

function RailItem({ place, active, open, may }: { place: Place; active: boolean; open: boolean; may: (r: Right) => boolean }) {
  const parts = place.parts?.filter((p) => !p.right || may(p.right));
  return (
    <li className="group relative">
      <Link href={place.href} prefetch={false} aria-label={place.label} aria-current={active ? 'page' : undefined} className={cn(entry, active ? 'bg-accent-bg font-semibold text-accent' : 'text-text')}>
        <Icon d={place.icon} />{open && <span className="truncate">{place.label}</span>}
      </Link>
      {!open && (
        <div className="absolute left-11 top-0 z-20 ml-1 hidden min-w-[190px] flex-col rounded-lg border border-border2 bg-card p-2 shadow-elev2 before:absolute before:-left-2.5 before:top-0 before:h-10 before:w-2.5 before:content-[''] group-focus-within:flex group-hover:flex [@media(max-height:900px)]:!hidden">
          <b className="px-2 pb-1.5 pt-1 text-[14px]">{place.label}</b>
          {parts?.map((p) => <Link key={p.href} href={p.href} prefetch={false} className="rounded-tag px-2 py-1.5 text-[13px] hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">{p.label}</Link>)}
        </div>
      )}
    </li>
  );
}

const PHONE = ['/', '/people', '/execution', '/audit'];

/**
 * What is around every page of the console: who is here, the search, the menu, and
 * the way out. It asks the server who the operator is and what they may do; a page
 * somebody may not open is not in their menu, and the server refuses it as well.
 */
export function Frame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const me = useRead(admin.me, 'me', 60_000);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState<boolean | null>(null);
  const [more, setMore] = useState(false);
  const [fault, setFault] = useState(false);

  const leave = useCallback(async (how: 'lock' | 'logout') => {
    const res = await fetch(`/api/auth/${how}`, { method: 'POST' }).catch(() => null);
    // Never look locked while the session is still open.
    if (!res?.ok && res?.status !== 401) return setFault(true);
    // A new page, so that nothing of the console stays in the memory of this one.
    window.location.assign(how === 'lock' ? `/locked?from=${encodeURIComponent(window.location.pathname + window.location.search)}` : '/login');
  }, []);
  useIdleLock(useCallback(() => void leave('lock'), [leave]));
  useEffect(() => { try { setOpen(localStorage.getItem('startova-admin-menu') === 'open'); } catch { /* closed */ } }, []);
  useEffect(() => setMore(false), [path]);
  useEffect(() => {
    const out = () => router.replace(`/login?from=${encodeURIComponent(window.location.pathname)}`);
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true); } };
    window.addEventListener(SIGNED_OUT, out);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener(SIGNED_OUT, out); window.removeEventListener('keydown', key); };
  }, [router]);

  const place = placeOf(path);
  const may = useCallback((r: Right) => !!me.data?.rights.includes(r), [me.data]);
  const groups = PLACES.map((g) => g.filter((p) => may(p.right))).filter((g) => g.length > 0);
  const allowed = !place || may(place.right);
  const phonePlaces = groups.flat().filter((p) => PHONE.includes(p.href));

  return (
    <LinkProvider value={Link as LinkLike}>
      <div className="flex h-dvh flex-col overflow-hidden bg-bg text-text">
        <a href="#page" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-2 focus:z-50 focus:rounded-control focus:bg-card focus:px-3 focus:py-2">Go to the page</a>
        <header className="z-30 flex shrink-0 items-center gap-2.5 border-b border-border bg-card px-4 py-2">
          <Link href="/" prefetch={false} aria-label="StartOva console, overview" className="shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><StartOvaLogo height={27} title="" /></Link>
          <Tag tone="accent">Admin</Tag>
          <button type="button" onClick={() => setSearch(true)} className={buttonClasses({ variant: 'outline', className: 'ml-3.5 min-w-0 max-w-[440px] flex-[1_1_200px] !justify-start !bg-bg !text-muted max-[760px]:hidden' })}>
            <Icon size={16} d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5" /><span className="flex-1 truncate text-left">Search pages and customers</span><Tag className="max-[1000px]:hidden">Ctrl K</Tag>
          </button>
          <span className="flex-1" />
          <Tag className="max-[1000px]:hidden" title="No order of StartOva ever reaches a broker.">Paper only</Tag>
          {me.data && <span className="max-w-[260px] truncate text-[12px] text-muted max-[1000px]:hidden" data-testid="operator">{me.data.email}, {ROLE_NAMES[me.data.role] ?? me.data.role}</span>}
          <button type="button" onClick={() => setSearch(true)} aria-label="Search" className="grid h-11 w-11 place-items-center rounded-control hover:bg-hover min-[761px]:hidden"><Icon d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5" /></button>
          <span className="flex gap-2.5 max-[760px]:hidden"><Button variant="outline" onClick={() => void leave('lock')}>Lock</Button><Button variant="outline" onClick={() => void leave('logout')}>Sign out</Button><ThemeButton /></span>
        </header>
        {fault && <p role="alert" className="flex shrink-0 items-center gap-3 border-b border-down px-4 py-2 text-[13px] text-down-text">The console could not be closed: its server does not answer. It is still open. Close this browser, or try again.</p>}
        <div className="flex min-h-0 flex-1">
          <nav aria-label="Main" className={cn('z-[12] flex shrink-0 flex-col gap-0.5 border-r border-border p-2 max-[760px]:hidden [@media(max-height:900px)]:overflow-y-auto', open ? 'w-[224px]' : 'w-14')}>
            <button type="button" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => { setOpen(!open); try { localStorage.setItem('startova-admin-menu', open ? 'closed' : 'open'); } catch { /* not remembered */ } }} className={cn(entry, 'shrink-0 text-accent')}>
              <span className={cn(open && 'rotate-180')}><Icon size={18} d="M5 5l7 7-7 7M12 5l7 7-7 7" /></span>{open && 'Close menu'}
            </button>
            {groups.map((g, i) => <div key={g[0]!.href}>{i > 0 && <span className="mx-1 my-1.5 block h-px bg-border" />}<ul className="flex flex-col gap-0.5">{g.map((p) => <RailItem key={p.href} place={p} active={p === place} open={open} may={may} />)}</ul></div>)}
          </nav>
          <main id="page" tabIndex={0} className="min-w-0 flex-1 overflow-auto focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
            {me.data ? <MeContext.Provider value={me.data}>{allowed ? children : <Refused />}</MeContext.Provider> : <div className="p-5">{me.error ? <Unavailable reason="The server does not answer, so the console cannot open." detail={me.error} onRetry={me.refresh} busy={me.busy} /> : <Skeleton className="h-[240px] w-full" />}</div>}
          </main>
        </div>
        <nav aria-label="Main, phone" className="flex shrink-0 border-t border-border2 bg-card min-[761px]:hidden">
          {phonePlaces.map((p) => <Link key={p.href} href={p.href} prefetch={false} aria-current={p === place ? 'page' : undefined} className={cn('flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[12px]', p === place ? 'font-semibold text-accent' : 'text-muted')}><Icon size={18} d={p.icon} />{p.label}</Link>)}
          <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[12px] text-muted"><Icon size={18} d="M4 7h16M4 12h16M4 17h16" />More</button>
        </nav>
        {more && (
          <div className="fixed inset-x-0 bottom-[57px] z-20 max-h-[70dvh] overflow-auto border-t border-border2 bg-card p-3 min-[761px]:hidden">
            <ul className="grid grid-cols-2 gap-1">{groups.flat().filter((p) => !PHONE.includes(p.href)).map((p) => <li key={p.href}><Link href={p.href} prefetch={false} className={cn(entry, 'h-11 text-[13px]')}><Icon size={18} d={p.icon} /><span className="truncate">{p.label}</span></Link></li>)}</ul>
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3"><Button variant="outline" onClick={() => void leave('lock')}>Lock</Button><Button variant="outline" onClick={() => void leave('logout')}>Sign out</Button><ThemeButton /></div>
          </div>
        )}
        {search !== null && me.data && <MeContext.Provider value={me.data}><Search open={search} onClose={() => setSearch(false)} /></MeContext.Provider>}
      </div>
    </LinkProvider>
  );
}

function Refused() {
  const me = useMe();
  return (
    <div className="flex max-w-[520px] flex-col items-start gap-2.5 p-5 text-[14px]">
      <h1 className="text-[20px] font-bold">You cannot open this page</h1>
      <p>Your role is {ROLE_NAMES[me.role] ?? me.role}. An owner can change it.</p>
      <Link href="/" prefetch={false} className={buttonClasses({ variant: 'outline' })}>Go to the overview</Link>
    </div>
  );
}
