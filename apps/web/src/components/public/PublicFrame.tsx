'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { StartOvaLogo, buttonClasses, cn } from '@startova/ui';
import { ASSISTANT_NAME } from '@/lib/assistant/identity';
import { useHydrateWorkspaceStore } from '@/lib/store/useHydrated';
import { resolveTheme, useWorkspaceStore, type ThemeName } from '@/lib/store/workspaceStore';
import { SiteFooter } from '@/components/footer/SiteFooter';

const LINKS: ReadonlyArray<[string, string]> = [
  ['Platform', 'platform'],
  [ASSISTANT_NAME, 'assistant'],
  ['Intelligence', 'startova-intelligence'],
  ['Pricing', 'pricing'],
  ['Security', 'security'],
];
const THEMES: ThemeName[] = ['light', 'dark', 'high-contrast'];

/** Light, dark, high contrast, and round again. The choice is the one the app uses. */
function ThemeButton() {
  useHydrateWorkspaceStore();
  const theme = useWorkspaceStore((s) => s.theme);
  const hydrated = useWorkspaceStore((s) => s.hasHydrated);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  useEffect(() => {
    if (hydrated) document.documentElement.setAttribute('data-theme', resolveTheme(theme));
  }, [hydrated, theme]);
  return (
    <button type="button" aria-label="Change theme" onClick={() => setTheme(THEMES[(THEMES.indexOf(resolveTheme(theme) as ThemeName) + 1) % 3]!)} className={buttonClasses({ variant: 'outline', className: '!px-2.5' })}>
      <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18zM12 3a9 9 0 0 1 0 18" /></svg>
    </button>
  );
}

export function PublicHeader() {
  const link = 'rounded-tag text-[14px] text-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-[760px]:hidden';
  return (
    <header className="flex flex-wrap items-center gap-x-[22px] gap-y-2 border-b border-border px-8 py-3 max-[760px]:gap-x-2.5 max-[760px]:px-4 max-[760px]:py-2.5">
      <Link href="/" aria-label="StartOva" className="rounded-tag focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"><StartOvaLogo height={30} title="" /></Link>
      <nav aria-label="Pages" className="ml-auto flex items-center gap-x-[22px]">
        {LINKS.map(([label, id]) => <Link key={id} href={`/#${id}`} className={link}>{label}</Link>)}
      </nav>
      <ThemeButton />
      <Link href="/login" className={buttonClasses({ variant: 'outline' })}>Sign in</Link>
      <Link href="/signup" className={buttonClasses({ className: 'max-[960px]:!hidden' })}>Create your account</Link>
    </header>
  );
}

/** Every page a visitor can open without an account. It scrolls itself: the body is fixed for the app. */
export function PublicFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="h-dvh overflow-y-auto overflow-x-hidden bg-bg text-[14px] text-text">
      <div className="flex min-h-full flex-col">
        <PublicHeader />
        <main className={cn('w-full flex-1', className)}>{children}</main>
        <SiteFooter />
      </div>
    </div>
  );
}

/** One short message or form in the middle of a public page. */
export function PublicBox({ title, children, ...props }: { title: string; children: ReactNode; role?: 'status' | 'alert' }) {
  return (
    <div className="mx-auto flex max-w-[440px] flex-col gap-3.5 px-5 py-12" {...props}>
      <h1 className="text-[26px] font-bold leading-[34px]">{title}</h1>
      {children}
    </div>
  );
}

/** The amber note under the sign-in choice: what went wrong, in the app's own words. */
export function PublicNote({ children }: { children: ReactNode }) {
  return <p role="alert" className="border-l-[3px] border-amber bg-amber-bg px-3 py-2.5 text-[13px] text-amber">{children}</p>;
}
