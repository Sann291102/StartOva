import Link from 'next/link';
import { buttonClasses } from '@startova/ui';

export default function NotFound() {
  return (
    <main className="mx-auto flex max-w-[440px] flex-col gap-3.5 px-5 py-12 text-[14px] text-text">
      <h1 className="text-[26px] font-bold leading-[34px]">This page does not exist</h1>
      <p>The address may be old. Nothing was changed.</p>
      <Link href="/" className={buttonClasses({ className: 'self-start' })}>Go to Overview</Link>
    </main>
  );
}
