'use client';

import { useState, type ReactNode } from 'react';
import { Button, Card, Change, ConfirmAction, FreshnessStamp, LimitNote, Locked, PageHeader, Skeleton, SymbolPeek, Tag, UiLink, Unavailable, buttonClasses, cn } from '@startova/ui';

const at = new Date('2026-12-23T09:02:00Z');
const Box = ({ title, children }: { title: string; children: ReactNode }) => (
  <Card className="flex flex-col gap-2.5 text-[14px]"><b>{title}</b>{children}</Card>
);
const Go = ({ children }: { children: string }) => <UiLink href="#" className={buttonClasses()}>{children}</UiLink>;

function States() {
  return (
    <>
      <PageHeader title="States" context="Every page uses the same few, in plain words." />
      <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr))]">
        <Box title="Loading">
          <div className="flex flex-col gap-[9px]">{['90%', '70%', '82%', '55%'].map((width) => <span key={width} style={{ width }}><Skeleton className="h-3" /></span>)}</div>
          <p className="text-[12px] text-muted">The shape of the page, never a made-up number.</p>
        </Box>
        <Box title="Empty"><p>No orders yet today.</p><Go>Open Trade</Go></Box>
        <Box title="No source"><Unavailable reason="StartOva has no source for company statements yet." detail="Says which thing is missing, not which setting." /></Box>
        <Box title="Not answering"><Unavailable className="!items-stretch" reason="Prices are not arriving. The last ones are from 14:32." onRetry={() => {}} /></Box>
        <Box title="Old price"><p><b>2,413.08</b> <FreshnessStamp state="late" at={at} /></p></Box>
        <Card className="text-[14px]"><b className="mb-2.5 block">Locked, with a look inside</b><Locked href="#" reason="Part of StartOva Intelligence. You keep seeing the price and the news." /></Card>
        <Box title="Limit beside the action">
          <div className="flex items-center gap-2.5"><Button variant="outline">New watchlist</Button><LimitNote used={2} limit={5} /></div>
          <div className="flex items-center gap-2.5"><Button variant="outline" disabled>New alert</Button><LimitNote used={20} limit={20} /></div>
        </Box>
        <Box title="Signed out"><p>Sign in to see your paper trades.</p><Go>Log in</Go></Box>
        <Box title="Session ended"><p>You were signed out after 30 days. Nothing was lost.</p><Go>Log in again</Go></Box>
        <Box title="Maintenance"><p>Planned: Saturday, 06:00 to 07:00. Paper orders wait until it ends.</p></Box>
        <Box title="Saved"><p className="text-up-text">Your limits are saved.</p></Box>
        <Box title="Could not save"><p className="text-down-text">Your limits were not saved. Check the connection and try again.</p><Button variant="outline">Try again</Button></Box>
      </div>
    </>
  );
}

const closes = [100, 103, 103.5, 104.5, 103, 101, 99, 99.4, 96, 98, 99.5, 101, 101, 97.5, 95, 98.5, 95.5, 97, 100.5, 96.5, 99, 102, 106, 110, 113, 112.5, 110.5, 112.5, 115.5, 115];

function Dialogs() {
  const [open, setOpen] = useState<'reset' | 'close' | 'limit' | null>(null);
  const [done, setDone] = useState('');
  const shut = () => setOpen(null);
  const finish = (what: string) => { setDone(what); shut(); };
  return (
    <>
      <PageHeader title="Small windows" context={done} />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={() => setOpen('reset')}>Reset the balance</Button>
        <Button variant="outline" onClick={() => setOpen('close')}>Close positions</Button>
        <Button variant="outline" onClick={() => setOpen('limit')}>Past the limit</Button>
        <SymbolPeek stock={{ symbol: 'BANK04', sector: 'Banks', price: 2413.08, changePct: 0.99, dayLow: 2380.2, dayHigh: 2431.9, closes, freshness: 'closed', at }} links={[{ href: '#research', label: 'Research' }, { href: '#trade', label: 'Trade' }, { href: '#list', label: 'Add to watchlist' }]} />
        <Tag>You</Tag><Tag tone="accent">Agent</Tag><Tag>Square-off</Tag><Change value={-0.3} />
      </div>
      <ConfirmAction open={open === 'reset'} title="Reset the paper balance?" effect="2 positions close, 1 waiting order is cancelled, and the balance returns to ₹10,00,000. Your history is kept." action="Reset to ₹10,00,000" stay="Keep my balance" onConfirm={() => finish('reset')} onClose={shut} />
      <ConfirmAction open={open === 'close'} title="Close all intraday positions?" effect="1 position will be sold at the market price on paper." action="Close 1 position" stay="Go back" onConfirm={() => finish('closed')} onClose={shut} />
      <ConfirmAction open={open === 'limit'} danger={false} title="Go past your own limit?" effect="You set 10 orders for today." reason={{ label: 'Why?', placeholder: 'Your reason is recorded' }} action="Place order 11" stay="Stop here" onConfirm={(why) => finish(why)} onClose={shut} />
    </>
  );
}

export function PartsBench({ board }: { board: 'States' | 'Dialogs' }) {
  return <main className={cn('min-h-screen px-5 pb-9')}>{board === 'States' ? <States /> : <Dialogs />}</main>;
}
