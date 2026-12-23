import Link from 'next/link';
import { StartOvaLogo, buttonClasses } from '@startova/ui';

export const metadata = { title: 'Logged out · StartOva', robots: { index: false } };

export default function SignedOutPage() {
  return (
    <div className="flex h-dvh flex-col overflow-y-auto bg-bg text-[14px] text-text">
      <header className="border-b border-border px-7 py-4"><StartOvaLogo height={27} className="block" /></header>
      <main className="grid flex-1 place-items-center px-5 py-8">
        <div className="flex w-full max-w-[440px] flex-col gap-4">
          <span className="grid h-[58px] w-[58px] place-items-center rounded-full bg-accent-bg text-accent">
            <svg width={26} height={26} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" aria-hidden="true"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-5 16-5 16 0" /></svg>
          </span>
          <h1 className="text-[26px] font-bold leading-[34px]">You are logged out</h1>
          <p className="text-[16px] leading-[25px]">Your paper trades, lists and lessons are saved. Paper orders that are waiting stay open until the market closes.</p>
          <div className="flex flex-wrap gap-2.5">
            <Link href="/login" className={buttonClasses()}>Log in again</Link>
            <Link href="/" className={buttonClasses({ variant: 'outline' })}>Go to the home page</Link>
          </div>
          <p className="text-[12px] text-muted">On a shared computer, close this window too. To log out of other devices, open Settings, Security after you log in.</p>
        </div>
      </main>
    </div>
  );
}
