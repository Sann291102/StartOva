import { Suspense } from 'react';
import { StartOvaLogo } from '@startova/ui';
import { AllowAgent } from '@/components/agents/AllowAgent';

export const metadata = { title: 'Connect your own AI · StartOva', robots: { index: false }, referrer: 'no-referrer' as const };

/** Where a person's own AI program sends them to be let in. Behind the sign-in like every page that is not public. */
export default function ConnectAgentPage() {
  return (
    <div className="flex h-dvh flex-col overflow-y-auto bg-bg text-[14px] text-text">
      <header className="border-b border-border px-7 py-4"><StartOvaLogo height={27} className="block" /></header>
      <main className="grid flex-1 place-items-center px-5 py-8"><Suspense><AllowAgent /></Suspense></main>
    </div>
  );
}
