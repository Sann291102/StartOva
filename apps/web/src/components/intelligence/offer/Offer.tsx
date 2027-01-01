'use client';

import dynamic from 'next/dynamic';
import type { ReactNode } from 'react';
import { GST_NOTE, INTELLIGENCE_PASSES, inr, passDuration } from '@startova/types';
import { UiLink, buttonClasses, cn } from '@startova/ui';
import { useCatalog } from '@/lib/query/useBilling';
import { PassCards } from '../new/PassCards';
import { BIG, PAD } from './draw';
import { Ideas, OrderBlock } from './OrderBlock';
import { SampleFootprint } from './SampleFootprint';
import { Screens } from './Screens';

/** In a file of its own: this address is fetched ahead by every page. */
const PlanCards = dynamic(() => import('../new/PlanCards').then((m) => m.PlanCards));
const FIRST = INTELLIGENCE_PASSES.reduce((a, b) => (b.priceInr < a.priceInr ? b : a));

const up = 'var(--green)';
const down = 'var(--red)';
/** The five screens in a few strokes each. */
const TILES: ReadonlyArray<{ to: string; name: string; text: string; picture: ReactNode }> = [
  { to: 'stage', name: 'Stage', text: 'The whole market in one picture', picture: <><path d="M4 50C50 46 80 20 120 10M4 50C50 40 80 34 120 28M4 50C50 48 80 44 120 42" fill="none" stroke={up} strokeWidth="2" /><path d="M4 50C50 54 80 58 120 60M4 50C50 60 80 72 120 76M4 50C50 62 80 84 120 92" fill="none" stroke={down} strokeWidth="2" /><path d="M128 4h14v46h-14z" fill={up} /><path d="M128 50h14v46h-14z" fill={down} /><path d="M156 4h40v20h-40zM156 28h40v20h-40z" fill={up} opacity=".25" /><path d="M156 52h40v20h-40zM156 76h40v20h-40z" fill={down} opacity=".25" /></> },
  { to: 'list', name: 'List', text: 'Every F&O stock, sorted your way', picture: <><path d="M4 8h4v14H4zM4 28h4v14H4zM4 48h4v14H4z" fill={up} /><path d="M4 68h4v14H4z" fill={down} /><path d="M16 12h44v6H16zM16 32h36v6H16zM16 52h48v6H16zM16 72h40v6H16z" fill="var(--text)" /><path d="M78 20l14-4 14-6 14 2 14-6M78 40l14-2 14-6 14 0 14-4M78 58l14 0 14-6 14 2 14-2" fill="none" stroke={up} strokeWidth="2" /><path d="M78 68l14 4 14 2 14 4 14 2" fill="none" stroke={down} strokeWidth="2" /><path d="M148 11h6v6h-6zM157 11h6v6h-6zM166 11h6v6h-6zM175 11h6v6h-6zM148 31h6v6h-6zM157 31h6v6h-6zM166 31h6v6h-6zM148 51h6v6h-6zM157 51h6v6h-6z" fill={up} /><path d="M148 71h6v6h-6zM157 71h6v6h-6zM166 71h6v6h-6z" fill={down} /></> },
  { to: 'stock', name: 'One stock', text: 'Its day, its marks and its ten checks', picture: <><path d="M92 62h104v14H92z" fill="var(--accent)" opacity=".25" /><path d="M14 40h8v14h-8zM30 50h8v12h-8zM46 58h8v12h-8zM150 20h8v12h-8zM166 28h8v14h-8zM182 40h8v16h-8z" fill={down} /><path d="M62 64h8v6h-8zM78 65h8v5h-8zM94 64h8v8h-8zM110 40h8v26h-8zM126 20h8v22h-8zM138 14h8v10h-8z" fill={up} /></> },
  { to: 'footprint', name: 'Footprint', text: 'Sold and bought at every price', picture: <><path d="M20 26h34v13H20zM20 58h34v13H20zM116 10h34v13h-34z" fill={down} opacity=".45" /><path d="M20 42h34v13H20zM116 26h34v13h-34zM116 42h34v13h-34z" fill={down} opacity=".2" /><path d="M62 26h34v13H62zM62 42h34v13H62zM158 10h34v13h-34z" fill={up} opacity=".2" /><path d="M62 58h34v13H62zM158 26h34v13h-34zM158 42h34v13h-34z" fill={up} opacity=".5" /><path d="M57 20h3v58h-3zM153 4h3v58h-3z" fill={up} /><path d="M16 42h3v13h-3zM97 42h3v13h-3zM112 26h3v13h-3zM193 26h3v13h-3z" fill="var(--accent)" /></> },
  { to: 'agents', name: 'Agents', text: 'Who checked what, and who disagreed', picture: <path d="M6 8h18v84H6zM30 9h18v82H30zM54 30h18v40H54zM78 42h18v16H78zM102 38h18v24h-18zM126 40h18v20h-18zM150 44h18v12h-18zM174 47h18v6h-18z" fill="var(--accent)" opacity=".75" /> },
];
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five'];

/**
 * `/intelligence` for somebody who has no pass yet: what the product is, shown on sample
 * data that says so, and then the prices. The server decides who sees this and what can be
 * bought. `footprint`: this server records footprints, so the view may be promised.
 */
export function Offer({ footprint }: { footprint: boolean }) {
  const catalog = useCatalog().data ?? null;
  const billing = Boolean(catalog?.billingEnabled);
  const tiles = TILES.filter((t) => t.to !== 'footprint' || footprint);
  const many = COUNT[tiles.length]!;
  const plans = catalog?.intelligencePlans ?? [];
  const three = plans.length > 0;
  const gold = plans.some((p) => p.key === 'gold' && p.state === 'on_sale') ? 'From Gold up' : 'With Gold, which is coming';
  const first = plans.find((p) => p.state === 'on_sale');
  const get = [three ? `The Stage, the List${footprint ? ', the Footprint' : ''} and every stock, live while the market is open` : `All ${many} screens, live while the market is open`, 'Order blocks, gaps, sweeps and breaks found for you across the F&O stocks', 'A record for each one, with its ten checks and its history', 'The Learning Hub, with lessons on order blocks, gaps, sweeps and structure', ...(three ? [`${gold}: the agents, and what each one checked`] : []), ...(catalog?.agentPaperTradingOpen ? [`${three ? `${gold}: agent` : 'Agent'} paper trading in your own paper account, once you agree and set your limits`] : [])];
  const not = ['Tips. It never says what to buy or sell', 'Entries, stops, targets or a promise of profit', 'Real orders. StartOva is paper trading only'];
  return (
    <div data-testid="intel-locked" data-reason="no_sentinel">
      <section className={cn(PAD, 'pb-7 pt-7')}>
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
          <div className="min-w-0 max-w-[740px] flex-[1_1_520px] max-[760px]:basis-full">
            <p className="pb-1 text-[14px] font-semibold text-accent">StartOva Intelligence</p>
            <h1 className="text-balance text-[38px] font-bold leading-[1.1] tracking-[-.015em] max-[760px]:text-[30px]">{many[0]!.toUpperCase() + many.slice(1)} live screens that show what the market did, and why</h1>
            <p className="max-w-[66ch] pt-3 text-[16px] text-muted">StartOva Intelligence finds the places price left in a hurry and checks each one in ten ways{footprint ? ', and opens the candle to show who was buying and who was selling' : ''}.</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <UiLink href="#plans" className={buttonClasses({ className: 'min-h-[46px] px-6 text-[15px]' })}>See plans, from {first ? `${inr(first.perDayInr)} a day` : inr(FIRST.priceInr)} + GST</UiLink>
            <span className="text-[13px] text-muted">{first ? `${inr(first.priceInr)} + GST for ${first.days} days` : passDuration(FIRST)}. Paid once, does not renew.</span>
          </div>
        </div>
        <nav aria-label="The screens" className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3 pt-6">
          {tiles.map((t) => <a key={t.to} href={`#${t.to}`} data-stage="light" className="stage block rounded-control px-2.5 pb-3 pt-2.5 hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"><svg viewBox="0 0 200 100" aria-hidden="true" className="block w-full">{t.picture}</svg><b className="block pt-2 text-[15px]">{t.name}</b><span className="block text-[13px] leading-snug text-muted">{t.text}</span></a>)}
        </nav>
      </section>
      <OrderBlock />
      <Ideas />
      {footprint && <SampleFootprint />}
      <Screens others={footprint ? 'The other four screens' : `The ${many} screens`} />

      <section aria-label="What you are paying for" className={cn(PAD, 'bg-accent-bg py-9')}>
        <h2 className={BIG}>So what exactly are you paying for?</h2>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-x-12 gap-y-6 pt-4 text-[15px]">
          {([['You get', get], ['You do not get', not]] as const).map(([title, list]) => <div key={title}><h3 className="pb-1 text-[16px] font-semibold">{title}</h3><ul>{list.map((l) => <li key={l} className="border-t border-border2 py-2">{l}</li>)}</ul></div>)}
        </div>
      </section>

      <section id="plans" aria-label="Plans" className={cn(PAD, 'scroll-mt-20 pb-14 pt-10 max-[760px]:pb-28')}>
        <h2 className={BIG}>{three ? 'Three plans, 28 days each' : 'Choose how long you want them'}</h2>
        <p className="max-w-[74ch] pb-4 pt-2 text-[16px] text-muted">{three ? 'Each plan opens everything in the one before it.' : `Every pass opens the same thing: all ${many} screens, every record, your pinned stocks and the Learning Hub.`}</p>
        {catalog && !billing && <p role="status" className="pb-3 text-[14px]">{catalog.notice || 'Payments are not enabled yet. No account can be charged.'}</p>}
        {three ? <PlanCards plans={plans} billing={billing} owned={null} footprint={footprint} agentTrades={catalog?.agentPaperTradingOpen === true} /> : <PassCards passes={INTELLIGENCE_PASSES} word={billing ? null : 'Unavailable'} testId="intelligence-passes" action="Continue to payment" catalog={catalog} />}
        <h3 className="pb-3 pt-9 text-[18px] font-semibold">What happens when you continue</h3>
        <ol className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-x-7 gap-y-4 text-[14px]">
          {[['Your billing address', 'GST is worked out from it, and you see the full total before you pay.'], ['Pay with Stripe', 'Stripe handles the payment. StartOva never sees your card details.'], ['Access opens', 'As soon as Stripe confirms the payment, this page becomes the Stage.'], ['Two emails arrive', 'An order confirmation with your end date, and an itemised receipt.']].map(([a, b]) => <li key={a} className="border-t-[3px] border-border2 pt-2.5"><b>{a}</b><p className="text-muted">{b}</p></li>)}
        </ol>
        <p className="max-w-[90ch] pt-6 text-[13px] text-muted">{GST_NOTE} Each {three ? 'plan' : 'pass'} is paid once and does not renew by itself. Buy another while one is running and its days are added after it. <UiLink href="/intelligence/plans" className="text-accent hover:underline">All plans</UiLink></p>
      </section>
    </div>
  );
}
