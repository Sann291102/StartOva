'use client';

import { useState } from 'react';
import { Button, Tag } from '@startova/ui';
import { Ask, type Asked } from '@/components/account/Ask';
import { ManagePosition } from '@/components/account/ManagePosition';
import { OwnExits } from '@/components/account/OwnExits';
import type { useAccount } from '@/components/account/parts';
import { Result } from '@/components/account/tables';
import { ownExits } from '@/lib/account/position';
import { PRODUCT, sideOf } from '@/lib/account/words';
import { fmt } from '@/lib/format';

/** What the person holds of the chart that is open, with their own stop and exit (board "Trade-Positions"). */
export function YourPosition({ account, symbol, onSetup }: { account: ReturnType<typeof useAccount>; symbol: string | null; /** Tara draws the setup of the agent's trade on the chart. Left out while there is none. */ onSetup?: () => void }) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const { open, orders, trades } = account;
  const held = open?.filter((p) => p.symbol === symbol) ?? [];
  const own = held.map((p) => ownExits(p, orders.data));
  return (
    <>
      {held.map((p) => (
        <section key={p.id} aria-label="Your position" data-testid="your-position" className="flex flex-col gap-2.5 rounded-card border border-border bg-card p-3.5">
          <div className="flex items-center gap-2"><h2 className="text-[14px] font-semibold">{p.agent ? 'Position of an agent' : 'Your position'}</h2><Tag tone="amber" className="ml-auto">Paper</Tag></div>
          <p><b className="block text-[22px] leading-7"><Result p={p} /></b><span className="text-[12px] text-muted">{Math.abs(p.quantity)} {sideOf(p.quantity).toLowerCase()}, {p.quantity > 0 ? 'bought' : 'sold'} at {fmt(p.avgPrice)}, {PRODUCT[p.productType].toLowerCase()}{p.priceStatus === 'stale' && '. There is no live price now'}</span></p>
          {/* An agent closes its own positions; a second stop beside its own would only confuse both. */}
          {!p.agent && <OwnExits position={p} orders={orders.data} />}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="danger" onClick={() => setAsked({ what: 'exit', row: p })}>Exit now</Button>
            <Button variant="outline" onClick={() => setAdding(p.id)}>Add quantity</Button>
          </div>
          {p.agent && onSetup && <Button variant="outline" onClick={onSetup}>Tara, draw the setup</Button>}
        </section>
      ))}
      {held.length > 0 && <LineKey stop={own.some((o) => o.stop)} exit={own.some((o) => o.exit)} />}
      <Ask asked={asked} onClose={() => setAsked(null)} />
      <ManagePosition position={held.find((p) => p.id === adding) ?? null} tab="add" orders={orders.data} trades={trades.data} onClose={() => setAdding(null)} />
    </>
  );
}

/** What the lines on the chart are, in words. */
function LineKey({ stop, exit }: { stop: boolean; exit: boolean }) {
  const line = (style: string, words: string) => <li className="flex items-center gap-2.5"><span aria-hidden="true" className={`w-6 border-t-2 ${style}`} />{words}</li>;
  return (
    <section aria-label="What the lines are" className="text-[13px]">
      <h2 className="pb-2 text-[14px] font-semibold">What the lines are</h2>
      <ul className="flex flex-col gap-1.5">
        {line('border-accent', 'The average price of the position')}
        {stop && line('border-dashed border-down-text', 'Where you said you would stop')}
        {exit && line('border-dashed border-up-text', 'Where you said you would close')}
      </ul>
      {(stop || exit) && <p className="pt-1.5 text-[12px] text-muted">A price outside the chart has no line.</p>}
    </section>
  );
}
