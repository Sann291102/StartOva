'use client';

import type { ReactNode } from 'react';
import { KeyValue, Skeleton, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { ContinueLearning, HomeNews, HomeWatchlist, PaperAccount } from '@/components/home/HomeParts';
import { useEvidence, useIntelligenceAccess } from '@/lib/intelligence/api';
import { useSessionStore } from '@/lib/store/sessionStore';
import type { TradePanel } from '@/lib/trade/layout';
import { NO_DEPTH } from './Views';

/** Names the structure scan reads: stocks of NSE. */
const SCANNED = /^[A-Z0-9&_-]{1,30}$/;

/** What StartOva Intelligence recorded for this stock. The server decides who may see it. */
function Intelligence({ symbol }: { symbol: string }) {
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const ok = signedIn && SCANNED.test(symbol);
  const access = useIntelligenceAccess(ok);
  const allowed = access.data?.allowed === true;
  const evidence = useEvidence(ok && allowed ? symbol : null);
  const e = evidence.data;
  const sides = e?.status === 'ok' ? [['Rising side', e.sides.bull] as const, ['Falling side', e.sides.bear] as const].filter(([, s]) => s.status !== 'none') : [];
  let body: ReactNode;
  if (!signedIn) body = <p className="text-[13px]">Sign in to see it.</p>;
  else if (!ok) body = <p className="text-[13px]">The structure scan does not read {symbol}.</p>;
  else if (access.isError) body = <Unavailable reason="Your access could not be checked right now." onRetry={() => void access.refetch()} busy={access.isFetching} />;
  else if (!access.data) body = <Skeleton className="h-[60px] w-full" />;
  else if (!allowed) body = <><p className="text-[13px]">{access.data.text}</p><UiLink href="/intelligence/plans" className={buttonClasses({ variant: 'outline', className: 'self-start' })}>See plans</UiLink></>;
  else if (evidence.isError) body = <Unavailable reason="The record cannot be loaded right now." onRetry={() => void evidence.refetch()} busy={evidence.isFetching} />;
  else if (!e) body = <Skeleton className="h-[60px] w-full" />;
  else if (e.status !== 'ok') body = <p className="text-[13px]">Market structure is not shown at the moment.</p>;
  else {
    body = (
      <>
        {sides.length === 0 && <p className="text-[13px]">No setup now.</p>}
        {sides.map(([name, s]) => s.status !== 'none' && <p key={name} className="text-[13px]">{name}: {s.stateLabel}. {s.tally.pass} of {s.tally.assessed} checks held.</p>)}
        <UiLink href={`/intelligence?symbol=${encodeURIComponent(symbol)}`} className="self-start text-[12px] text-accent hover:underline">Open the record</UiLink>
      </>
    );
  }
  return <div data-testid="trade-intelligence-panel" className="flex flex-col gap-2.5">{body}<p className="text-[12px] text-muted">How the market is structured and why. Never a buy or sell instruction.</p></div>;
}

const Title = ({ children }: { children: string }) => <h2 className="pb-2.5 text-[14px] font-semibold">{children}</h2>;

/** The small panels of the narrow column. Each shows what its own page shows, from the same source. */
export function SidePart({ kind, symbol }: { kind: Exclude<TradePanel, 'chart' | 'orderTicket' | 'blotter' | 'optionChain'>; symbol: string }) {
  switch (kind) {
    case 'news': return <HomeNews lines={5} />;
    case 'watchlist': return <HomeWatchlist />;
    case 'portfolio': return <PaperAccount />;
    case 'learning': return <ContinueLearning />;
    case 'sentinel': return <div className="border-t border-border pt-4"><Title>Intelligence</Title><Intelligence symbol={symbol} /></div>;
    case 'research':
      return (
        <div className="border-t border-border pt-4">
          <Title>Research</Title>
          <KeyValue items={[['Company and figures', ''], ['Results and balance sheet', '&section=financials'], ['Price and structure', '&section=price'], ['Your notes', '&section=notes']].map(([label, section]) => ({ label, value: <UiLink key={label} href={`/research?symbol=${encodeURIComponent(symbol)}${section}`} className="font-normal text-accent hover:underline">Open</UiLink> }))} />
        </div>
      );
    case 'depth': return <div className="border-t border-border pt-4"><Title>Market depth</Title><p className="text-[13px]">{NO_DEPTH}</p></div>;
  }
}
