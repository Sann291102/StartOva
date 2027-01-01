'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { INTELLIGENCE_PASSES, LEARNING_MONTHLY, LEARNING_MONTHLY_INR, cheapestPerDayInr, inr, usd } from '@startova/types';
import { Button, Card, Change, DataTable, SectorMap, Tag, TaraStar, buttonClasses, cn } from '@startova/ui';
import { AUTH_COPY, readAuthMode, type AuthMode } from '@/lib/auth-mode';
import { useVoiceOutput } from '@/lib/assistant/useVoiceOutput';
import type { PlanOnPage } from '@/lib/payments';
import { useCatalog } from '@/lib/query/useBilling';
import { NameYourAssistant } from './NameYourAssistant';
import { PublicFrame } from './PublicFrame';
import { FanPicture, SampleCandles } from './SamplePictures';
import { RISERS, SAMPLE_STOCKS, sampleStock, type FanShape } from './sample-market';
import { SignInPanel } from './SignInPanel';

/*
 * The landing page of the approved design (boards Landing and Phone-Landing).
 *
 * Two rules for its words: nothing is described that does not work today, and
 * nothing here tells anybody what to trade. Prices come from the same list the
 * checkout uses. All market pictures are sample data and say so.
 */

const WIDE: FanShape = { width: 1440, height: 712, from: 64, to: 1120, bar: 1226, top: 44, bottom: 650, steps: 26, power: 1.8, amp: 1.5 };
const NARROW: FanShape = { width: 390, height: 290, from: 14, to: 262, bar: 300, top: 16, bottom: 274, steps: 18, power: 1.8, amp: 1.5 };
const HOURS: ReadonlyArray<[string, number]> = [['12:00', 0.44], ['13:00', 0.6], ['14:00', 0.76], ['15:00', 0.92]];

const big = 'text-balance text-[32px] font-bold leading-10 tracking-[-.015em] max-[1100px]:text-[26px] max-[1100px]:leading-[33px]';
const lead = 'max-w-[66ch] text-[16px] leading-[26px] text-muted';
const h3 = 'text-[17px] font-semibold leading-6';

function Part({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  return <section id={id} className={cn('mx-auto max-w-[1240px] scroll-mt-0 px-8 pt-[72px]', className)}>{children}</section>;
}
const Two = ({ left, right, wide }: { left: ReactNode; right: ReactNode; wide?: boolean }) => (
  <div className="flex flex-wrap gap-x-14 gap-y-7">
    <div className="min-w-0 flex-[1_1_380px] max-[760px]:basis-full">{left}</div>
    <div className={cn('min-w-0 max-[760px]:basis-full', wide ? 'flex-[1.5_1_420px]' : 'flex-[1_1_420px]')}>{right}</div>
  </div>
);
const Points = ({ items, className }: { items: readonly string[]; className?: string }) => <ul className={cn('list-disc pl-[18px]', className)}>{items.map((i) => <li key={i} className="py-1">{i}</li>)}</ul>;
const Titled = ({ items, min, gap, className }: { items: ReadonlyArray<readonly [string, string]>; min: number; gap: number; className?: string }) => (
  <div className="grid" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, columnGap: gap }}>
    {items.map(([a, b]) => <div key={a} className={className}><h3 className={h3}>{a}</h3><p className="pt-1 text-muted">{b}</p></div>)}
  </div>
);
const SampleHead = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 pb-2.5"><b className="text-[17px]">{title}</b>{children}<Tag tone="amber" className="ml-auto">Sample data</Tag></div>
);
function Rows({ caption, head, rows }: { caption: string; head: readonly string[]; rows: ReadonlyArray<readonly string[]> }) {
  const paint = (cell: string) => (cell === 'Holds' ? 'text-up-text' : cell === 'Does not hold' ? 'text-down-text' : cell === 'Not assessed' ? 'text-muted' : undefined);
  return <DataTable<readonly string[]> caption={caption} rows={rows} rowKey={(r) => r[0]!} columns={head.map((label, i) => ({ key: label, label, align: 'left' as const, cell: (r) => <span className={paint(r[i]!)}>{r[i]}</span> }))} />;
}

const STAR = RISERS[1]!; // the sample stock the Intelligence pictures are about
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const SURFACES = [
  { name: 'StartOva Intelligence', premium: true, text: 'Research agents read live market structure through the session, and every reading keeps the evidence it was built from.', points: ['The indices and stocks StartOva scans, read live in market hours', 'An evidence record behind each reading: the candles, the checks, and the agents that agreed or disagreed', 'Symbols you pin, kept on one watch list', 'The Learning Hub included'] },
  { name: 'Research', text: 'Company data, news and market structure on one screen, with each fact traced to its source.', points: ['Overview, ratios, shareholding and corporate actions for each symbol', 'News with sentiment, technicals and stated risk factors', '“Explain this company”: one plain-language summary across all of it'] },
  { name: 'Learning Hub', text: 'Concepts and repeatable playbooks tied to the instruments you are looking at.', points: ['Ordered paths, with progress, bookmarks and search', 'Case studies that explain what happened and why', 'Every lesson traces to a validated source, or it is not published'] },
  { name: 'Markets and Trade', text: 'Charts, option chains, portfolio and paper orders in one workspace.', points: ['Indices, sector map, movers, watchlists and a live ticker', 'Option chain with Greeks, open interest and contract analysis', 'An order ticket that shows what a position blocks, not just its value', 'Positions, holdings, orders and P&L in the same place'] },
];

function SampleMap() {
  const [seen, setSeen] = useState<string | null>(null);
  const stocks = useMemo(() => SAMPLE_STOCKS.map((s) => ({ symbol: s.symbol, sector: s.sector, changePct: s.change, size: s.value + 60 })), []);
  const stock = seen ? sampleStock(seen) : null;
  return (
    <>
      <SampleHead title="Market map"><span role="status" className="text-[12px] text-muted">{stock ? <>{stock.symbol}, {stock.sector} <Change value={stock.change} /></> : 'Choose a stock'}</span></SampleHead>
      <SectorMap stocks={stocks} height={400} label="Sample market map" onOpen={setSeen} />
    </>
  );
}

const PICTURES: ReadonlyArray<() => ReactNode> = [
  () => (
    <>
      <SampleHead title={STAR.symbol}><b>{rupees(STAR.price)}</b><Change value={STAR.change} /><Tag>Waiting for retest</Tag></SampleHead>
      <SampleCandles width={760} height={330} seed={51} last={STAR.price} volume events labels={['10:00', '11:15', '12:30', '13:45', '15:00']} label="Sample candles with event markers" />
      <p className="pt-2 text-[12px] text-muted">8 of 10 checks hold. 6 agents agree, 1 disagrees. It is a record, not advice.</p>
    </>
  ),
  () => {
    const s = sampleStock('BANK04');
    return (
      <>
        <SampleHead title={s.symbol}><b>{rupees(s.price)}</b><Change value={s.change} /></SampleHead>
        <SampleCandles width={760} height={260} seed={14} last={s.price} average labels={['Sep', 'Oct', 'Nov', 'Dec']} label="Sample daily candles" />
        <Rows caption="Where the data comes from" head={['What you see', 'Where it comes from']} rows={[['Last price and day range', 'Market feed'], ['Ratios and shareholding', 'Published company data'], ['Headlines', 'The named publisher, with a link'], ['Financial statements', 'No source yet, so it says so']]} />
      </>
    );
  },
  () => (
    <>
      <SampleHead title="Learning Hub" />
      <Rows caption="Sample lessons" head={['Lesson', 'Path', 'Your progress']} rows={[['Reading a candlestick', 'First steps', 'Done'], ['Trend: higher highs and higher lows', 'First steps', 'Done'], ['Support and resistance zones', 'Price action', 'Reading'], ['Risk per trade and position size', 'Risk', 'Next'], ['Reading RSI, MACD and ATR', 'Indicators', 'Not started'], ['Option Greeks: delta, theta and implied volatility', 'Options', 'Not started']]} />
      <div className="pt-3.5"><SampleCandles width={760} height={170} seed={23} last={120} labels={['Sep', 'Oct', 'Nov', 'Dec']} label="Drawing from a lesson" /></div>
    </>
  ),
  () => <SampleMap />,
];

function Surfaces() {
  const [open, setOpen] = useState(0);
  return (
    <Two wide
      left={SURFACES.map((s, i) => (
        <button key={s.name} type="button" aria-pressed={open === i} onClick={() => setOpen(i)} className={cn('block w-full border-l-[3px] py-4 pl-[18px] pr-3.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', open === i ? 'border-accent bg-accent-bg' : 'border-border2 hover:bg-hover')}>
          <span className={cn(h3, 'flex items-center gap-2.5')}>{s.name}{s.premium && <Tag tone="amber" className="font-normal">Premium</Tag>}</span>
          <span className="block pt-1 text-muted">{s.text}</span>
        </button>
      ))}
      right={<><Card className="!px-5">{PICTURES[open]!()}</Card><Points items={SURFACES[open]!.points} className="pt-3.5" /></>}
    />
  );
}

const GET: ReadonlyArray<readonly [string, string]> = [
  ['A workspace, not a website', 'One shell for every surface: a menu, a live ticker, a search box that also runs commands, keyboard shortcuts, and light, dark and high-contrast themes. Your layout stays yours.'],
  ['Paper trading from the first minute', 'Every account runs on simulated execution, with ₹10,00,000 of paper money. No order, yours or an agent’s, is ever sent to a broker.'],
  ['An assistant that operates the app', 'Ask for a screen and it opens. Ask what a chart or an option chain is doing and you hear it in plain language.'],
  ['Research that shows its working', 'Each reading is stored with the evidence behind it, and nothing is filled in when data is missing.'],
  ['Learning attached to what you just did', 'Concepts, price action, indicators, risk, psychology and case studies, shown when they are relevant.'],
  ['Limits built into the system', 'The assistant cannot place, change or cancel an order. An agent can trade only on paper, in your account, after you agree and inside limits you set.'],
];

const ANSWERS: ReadonlyArray<readonly [string, string]> = [
  ['What is StartOva?', 'One workspace for markets, research, risk and learning. Charts, option chains, your portfolio and order entry sit in the same place as the research and the lessons.'],
  ['What is StartOva Intelligence?', 'The premium research layer. Its agents read live market structure through the session and keep the evidence behind every reading. It explains. It never tells you what to buy or sell.'],
  ['Can you place trades for me?', 'No, and not as a setting either. I can open any screen and read you a price, but I have no order action.'],
  ['Will you tell me what to buy?', 'No. I describe what the market is doing, show the evidence and stop there. If you want a signal service, this is not one.'],
  ['What does it cost?', 'A free account has the workspace, research and paper trading, with no card. The paid plans are further down this page.'],
  ['Do I need a broker to start?', 'No. Everything here is paper trading against live prices, so nothing you do can move real money.'],
];

function AskTara() {
  const [asked, setAsked] = useState(0);
  const [aloud, setAloud] = useState(false);
  const speech = useVoiceOutput(aloud);
  const [question, answer] = ANSWERS[asked]!;
  return (
    <Two
      left={
        <>
          {ANSWERS.map(([q, a], i) => (
            <button key={q} type="button" aria-pressed={asked === i} onClick={() => { setAsked(i); speech.speak(a); }} className={cn('block min-h-[44px] w-full border-b border-border text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', asked === i ? 'font-semibold' : 'text-accent hover:underline')}>{q}</button>
          ))}
          <p className="pt-2.5 text-[12px] text-muted">These answers are written by StartOva, not generated.</p>
        </>
      }
      right={
        <>
          <Card className="flex min-h-[210px] flex-col gap-3.5 text-[15px] leading-6">
            <p className="self-end rounded-card bg-accent-bg px-3.5 py-[9px]">{question}</p>
            <p aria-live="polite">{answer}</p>
            {speech.supported && speech.hasVoice && (
              <Button variant="outline" aria-pressed={aloud} onClick={() => { if (aloud) speech.cancel(); setAloud(!aloud); }} className="mt-auto self-start">{aloud ? 'Mute Tara' : 'Let Tara speak'}</Button>
            )}
          </Card>
          <NameYourAssistant />
        </>
      }
    />
  );
}

const PASSES = INTELLIGENCE_PASSES.slice(1);
const PLANS = [
  { name: 'Free', price: 'Free', note: 'No card required', points: ['The full workspace, watchlists and research', 'Paper trading with ₹10,00,000 of practice money', 'Learning Hub lessons browsable'], action: 'Create your account', href: '/signup' },
  { name: 'Learning Hub', price: inr(LEARNING_MONTHLY_INR / 100), note: `per month in India, ${usd(LEARNING_MONTHLY)} elsewhere`, points: ['Every lesson unlocked', 'The full curriculum, updated as it grows'], action: 'See the lessons', href: '/learning/library' },
  {
    name: 'StartOva Intelligence', price: inr(INTELLIGENCE_PASSES[0]!.priceInr), note: `+ GST for 24 hours, from about ${inr(cheapestPerDayInr(INTELLIGENCE_PASSES))} a day on longer passes`,
    points: [`Passes of ${PASSES.map((p) => p.days).join(', ').replace(/, (\d+)$/, ' and $1')} days: ${PASSES.map((p) => inr(p.priceInr)).join(', ')} + GST`, 'Live market-structure research with its evidence, and the Learning Hub'],
    action: 'All passes', href: '/intelligence/plans',
  },
];

/** Free, and Basic, Gold and Premium once the server sells them; until then the list above. */
const threePlans = (sold: readonly PlanOnPage[], agentTrades: boolean) => [
  PLANS[0]!,
  ...sold.map((p) => ({
    name: p.name.replace('StartOva ', ''), price: `${inr(p.perDayInr)} a day`, note: `${inr(p.priceInr)} + GST for ${p.days} days, paid once${p.state === 'coming' ? '. Coming, not on sale yet' : ''}`,
    points: p.key === 'basic' ? ['Live market-structure research with its evidence', 'Every lesson of the Learning Hub'] : p.key === 'gold' ? ['Everything in Basic', 'The agents, and what each one checked', ...(agentTrades ? ['Agent paper trading in your paper account, once you turn it on'] : [])] : ['Everything in Gold', 'AI chat to write and test your own rules'],
    action: 'See the plans', href: '/intelligence/plans',
  })),
];

const FAQ: ReadonlyArray<readonly [string, string]> = [
  ['Will StartOva tell me what to buy?', 'No. Every surface explains what it sees, shows the evidence and stops there. It never gives a buy or sell instruction or a price target. If you want a signal service, this is not one.'],
  ['Can the AI place trades?', 'Only simulated ones. An agent’s paper order passes the same engine and checks as your own, and every decision, taken or refused, is recorded. Agent trading is off until you agree to it.'],
  ['Do I need a broker account to start?', 'No. Everything is paper trading against live prices. Connecting a broker only lets StartOva read market data through it.'],
  ['What does it actually cost to try?', 'Nothing. A free account has the workspace, research and paper trading.'],
  ['Which markets does it cover?', 'Indian equities, indices and F&O first: NIFTY, BANKNIFTY, SENSEX, the option chain and the sector map. Crypto and forex prices sit beside them.'],
  ['What happens to my data?', 'It is used to give you better observations, and for nothing else. It is never sold, and there is no advertising. The Security page says what is in place and what is not yet.'],
];

/* Each line must be provable in this repository. The whole picture, with the gaps, is /legal/security. */
const SECURITY = [
  'Encryption in transit: TLS everywhere, with strict transport security enforced',
  'Broker credentials encrypted at rest, bound to your account, with the key held outside the database',
  'One-time sign-in codes over email and SMS, stored hashed, expiring and rate-limited',
  'A single audited way in: every request passes one policy layer',
  'Session, plan and audit handling built into the core',
];

export function Landing() {
  const [mode, setMode] = useState<AuthMode>('login');
  // Part of Intelligence, and said only while the server has it switched on.
  const catalog = useCatalog().data;
  const agentTrades = catalog?.agentPaperTradingOpen === true;
  const plans = catalog?.intelligencePlans?.length ? threePlans(catalog.intelligencePlans, agentTrades) : PLANS;
  // Older links still arrive here: /?auth=signup#auth.
  useEffect(() => {
    const wanted = readAuthMode(window.location.search, window.location.hash);
    if (!wanted) return;
    setMode(wanted);
    document.getElementById('auth')?.scrollIntoView({ block: 'start' });
  }, []);
  const large = '!min-h-[46px] !px-5 !text-[15px]';

  return (
    <PublicFrame>
      <div className="stage relative">
        <div className="absolute left-16 top-11 z-[1] max-w-[640px] max-[1100px]:static max-[1100px]:max-w-none max-[1100px]:px-5 max-[1100px]:pb-2 max-[1100px]:pt-7">
          <h1 className="text-balance text-[54px] font-bold leading-[60px] tracking-[-.025em] max-[1100px]:text-[38px] max-[1100px]:leading-[43px]">Your next chapter in the markets starts here.</h1>
        </div>
        <FanPicture shape={WIDE} count={34} names={7} times={HOURS} live className="max-[1100px]:hidden" />
        <FanPicture shape={NARROW} count={26} bar={6} dot={5} line={0.7} className="min-[1101px]:hidden" />
        <div className="absolute bottom-[34px] left-16 z-[1] max-w-[500px] max-[1100px]:static max-[1100px]:max-w-none max-[1100px]:px-5 max-[1100px]:pb-7 max-[1100px]:pt-2">
          <p className="text-[17px] leading-[26px]">Research and paper trading for Indian markets, on live prices. Every reading keeps its evidence, and nothing here moves real money.</p>
          <div className="flex flex-wrap gap-2.5 pb-3 pt-[18px]">
            <Link href="/signup" className={buttonClasses({ className: large })}>Create your account</Link>
            <a href="#platform" className={buttonClasses({ variant: 'outline', className: large })}>See what’s inside</a>
          </div>
          <p className="text-[13px] text-muted">No card required. Paper trading only.</p>
        </div>
      </div>
      <p className="px-16 pt-2.5 text-[12px] text-muted max-[760px]:px-5">Sample data. Every line is one F&amp;O stock, as % from its previous close.<span className="max-[1100px]:hidden"> Point at a line to name it.</span></p>

      <Part id="platform">
        <h2 className={big}>Four surfaces. One continuous workspace.</h2>
        <p className={cn(lead, 'pb-6 pt-2')}>Each does one job well, and moving between them never feels like leaving. Choose one to see it.</p>
        <Surfaces />
      </Part>

      <Part id="brief">
        <h2 className={big}>What you are actually getting.</h2>
        <p className={cn(lead, 'py-2')}>Six things, plainly. If none of them are what you came for, you will have found out before signing up.</p>
        <dl>
          {GET.map(([a, b]) => (
            <div key={a} className="flex flex-wrap gap-x-10 gap-y-1 border-b border-border py-[18px]">
              <dt className={cn(h3, 'flex-[1_1_300px]')}>{a}</dt>
              <dd className="max-w-[72ch] flex-[2_1_420px] text-[15px] leading-6 text-muted max-[760px]:basis-full">{b}</dd>
            </div>
          ))}
        </dl>
      </Part>

      <Part id="assistant">
        <div className="flex flex-wrap items-center gap-x-7 gap-y-5 pb-[22px]">
          <TaraStar size={116} />
          <div className="flex-[1_1_420px] max-[760px]:basis-full">
            <h2 className={big}>She runs the platform. Ask her about it.</h2>
            <p className={cn(lead, 'pt-1.5')}>Tara is the same assistant you get inside StartOva, on every screen, by text or by voice.</p>
          </div>
        </div>
        <AskTara />
        <Titled min={300} gap={40} className="pt-[26px]" items={[['Say where you want to go', '“Open the option chain.” “Show my portfolio.” “Find my losing trades.” It opens at once. A locked feature takes you to the plans, never to a dead end.'], ['Or ask what you are looking at', 'A specialist that knows the chart, the chain or your holdings answers, and says how recent the data is.'], ['Where it stops', 'She cannot place, change or cancel an order, tell you what to buy, name a price target, or reach another person’s data.']]} />
        <h3 className={cn(h3, 'pb-1.5 pt-7')}>The specialists behind her answers</h3>
        <div className="grid gap-x-8 [grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))]">
          {[['AI Researcher', 'Sends what you ask to the right specialist and holds the thread'], ['Technical Analysis', 'Reads chart structure: EMA, VWAP, observed support and resistance'], ['Option Chain Analysis', 'Explains PCR, max pain, IV skew and open-interest shifts'], ['Company Analysis', 'Company data, ratios, shareholding, corporate actions and risk factors'], ['News Analysis', 'Sums up what moved, and says what it cannot know'], ['Portfolio Insights', 'Describes concentration, movers and sector tilt across your holdings'], ['Strategy Builder', 'Explains multi-leg option structures and their payoff. You add every leg'], ['Learning Assistant', 'Answers “what does this actually mean” anywhere in the product']].map(([a, b]) => (
            <div key={a} className="border-t border-border pb-4 pt-3"><b>{a}</b><p className="pt-0.5 text-[13px] text-muted">{b}</p></div>
          ))}
        </div>
      </Part>

      <Part id="startova-intelligence">
        <h2 className={cn(big, 'max-w-[820px]')}>StartOva Intelligence shows how the market is structured, and why.</h2>
        <p className={cn(lead, 'pb-6 pt-2')}>A team of research agents reads live market structure through the session: what price did, and whether the agents agree. It explains what it sees. It never tells you what to buy or sell.</p>
        <Two
          left={
            <>
              <h3 className={h3}>What a reading sounds like</h3>
              <blockquote className="mt-2.5 border-l-[3px] border-accent pl-[18px] text-[19px] leading-[29px]">“Price is back at the level it broke out from yesterday. Volume is below the 20-day average and open interest is declining, so the retest has thin participation so far.”</blockquote>
              <p className="pb-[22px] pt-3 text-muted">Evidence first, then the structure it describes.</p>
              <h3 className={h3}>Corroboration, not triggers</h3>
              <p className="pb-[18px] pt-1 text-muted">Each check is a piece of evidence, not a verdict. The agents that disagreed are shown beside the ones that agreed.</p>
              <h3 className={h3}>Show me why</h3>
              <p className="pb-[18px] pt-1 text-muted">Every reading opens into its record. If there is no real market data behind it, it says unavailable.</p>
              <Card look="alert">Paper only. {agentTrades && 'If you turn it on, an agent also opens and closes simulated trades in your paper account, inside limits you set. '}No broker is involved.</Card>
            </>
          }
          right={
            <Card>
              <SampleHead title={STAR.symbol}><Tag>Waiting for retest</Tag></SampleHead>
              <Rows caption="Sample checks" head={['Check', 'Reading']} rows={[...['Market structure', 'Zone intact', 'Zone fresh', 'Break of structure', 'Liquidity check', 'VWAP', 'MTF confirm, 15 min and 1 hour', 'Sector strength'].map((c) => [c, 'Holds']), ['Relative volume', 'Does not hold'], ['First retest', 'Not assessed']]} />
              <p className="pt-2.5 text-[12px] text-muted">8 of 10 hold. A count, not a probability.</p>
            </Card>
          }
        />
      </Part>

      <Part id="learning">
        <Two
          left={
            <>
              <h2 className={big}>Learning that knows what you just did.</h2>
              <p className={cn(lead, 'pb-5 pt-2')}>A full curriculum in ordered paths, and reachable from inside the session when the concept is the one you need.</p>
              <h3 className={h3}>Nothing is published unchecked</h3>
              <p className="pb-4 pt-1 text-muted">Each lesson traces back to a validated concept, historical example or backtest result. Older versions are kept, so you can see what changed.</p>
              <h3 className={h3}>Education, not a signal service</h3>
              <p className="pt-1 text-muted">A case study explains what happened and why. It will not tell you that a pattern means buy now.</p>
            </>
          }
          right={
            <>
              <SampleCandles width={760} height={230} seed={23} last={120} average labels={['Sep', 'Oct', 'Nov', 'Dec']} label="Sample drawing from a lesson" />
              <ul className="columns-2 gap-x-8 pt-3">
                {['Trading Basics', 'Advanced Concepts', 'Price Action', 'Indicators', 'Market Structure', 'Risk Management', 'Psychology', 'Backtesting', 'Historical Case Studies', 'News Analysis', 'Interactive Lessons', 'Concept Maps'].map((t) => <li key={t} className="break-inside-avoid border-b border-border py-[7px]">{t}</li>)}
              </ul>
            </>
          }
        />
      </Part>

      <Part id="intelligence">
        <h2 className={big}>Intelligence you can argue with.</h2>
        <p className={cn(lead, 'pb-1 pt-2')}>Three commitments the platform is built around.</p>
        <Titled min={320} gap={40} className="pt-[18px]" items={[['Observation, never advice', 'StartOva explains what it sees and why it matters. It never issues a buy or sell instruction. That is a rule of the system, not a setting.'], ['Everything premium is explainable', 'Any conclusion can show its reasoning, its evidence and what changed since last time.'], ['One workspace, many surfaces', 'Markets, research, risk and learning share the same menu, state and memory.']]} />
      </Part>

      <Part id="start">
        <h2 className={big}>What happens after you sign up.</h2>
        <p className={cn(lead, 'pb-[22px] pt-2')}>A short setup runs once, so the platform knows enough about you to be useful on day one.</p>
        <ol className="grid gap-x-7 gap-y-6 [grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr))]">
          {[['Tell us where you are', 'Your experience, what you are here for, and the markets you care about.'], ['Set a risk profile', 'Conservative, moderate or aggressive: the baseline before you have any history here.'], ['Choose your workspace', 'Which surface you want to open into every day.'], ['Take the tour', 'The menu, the search, and what StartOva Intelligence is and is not.'], ['Start on paper', 'You land in your workspace with nothing connected to real money.']].map(([a, b], i) => (
            <li key={a} className="border-t-[3px] border-accent pt-3"><span className={h3}>{i + 1}. {a}</span><p className="pt-1 text-muted">{b}</p></li>
          ))}
        </ol>
      </Part>

      <Part id="pricing">
        <h2 className={big}>What it costs, in full.</h2>
        <p className={cn(lead, 'pb-[22px] pt-2')}>Work out the bill before you hand over an email address.</p>
        <div className={cn('grid gap-px overflow-hidden rounded-card border border-border2 bg-border2', plans === PLANS ? '[grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr))]' : 'grid-cols-4 max-[1100px]:grid-cols-2 max-[640px]:grid-cols-1')}>
          {plans.map((p, i) => (
            <div key={p.name} className={cn('flex flex-col gap-1.5 px-6 py-[22px]', i === 2 ? 'bg-accent-bg' : 'bg-card')}>
              <h3 className={h3}>{p.name}</h3>
              <span className="text-[34px] font-bold leading-[42px]">{p.price}</span>
              <span className="min-h-[38px] text-[13px] text-muted">{p.note}</span>
              <Points items={plans === PLANS && i === 2 && agentTrades ? [...p.points, 'Agent paper trading in your paper account, once you turn it on'] : p.points} className="flex-1 pb-3.5" />
              <Link href={p.href} prefetch={false} className={buttonClasses({ variant: i === 0 ? 'primary' : 'outline' })}>{p.action}</Link>
            </div>
          ))}
        </div>
        <p className="max-w-[90ch] pt-3.5 text-muted">Payments are taken by Stripe. {plans === PLANS ? 'Passes are paid once and do not renew by themselves. The Learning Hub renews until you cancel.' : 'Plans are paid once and do not renew by themselves.'} A plan never changes how a paper order is filled.</p>
      </Part>

      <Part id="security">
        <Two
          left={
            <>
              <h2 className={big}>Security is the product, not a page.</h2>
              <p className={cn(lead, 'pb-3.5 pt-2')}>Your credentials and strategy stay yours. This is what is in place today.</p>
              <Link href="/legal/security" className={buttonClasses({ variant: 'outline' })}>Read the Security page</Link>
            </>
          }
          right={
            <ul>
              {SECURITY.map((t) => (
                <li key={t} className="flex gap-3 border-b border-border py-3">
                  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinejoin="round" aria-hidden="true" className="mt-0.5 flex-none text-accent"><path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z" /></svg>
                  {t}
                </li>
              ))}
            </ul>
          }
        />
      </Part>

      <Part id="faq">
        <h2 className={cn(big, 'pb-2.5')}>The questions worth asking first.</h2>
        {FAQ.map(([q, a], i) => (
          <details key={q} open={i === 0} className="border-b border-border py-4">
            <summary className="min-h-[28px] cursor-pointer rounded-tag text-[16px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">{q}</summary>
            <p className="max-w-[78ch] pt-1.5 text-[15px] leading-6 text-muted">{a}</p>
          </details>
        ))}
      </Part>

      <Part id="auth" className="!pt-20 pb-20">
        <div className="flex flex-wrap items-start justify-center gap-x-[72px] gap-y-8">
          <div className="max-w-[460px] flex-[1_1_360px] max-[760px]:basis-full">
            <TaraStar size={96} />
            <h2 className={cn(big, 'pt-2.5')}>{AUTH_COPY[mode].heading}</h2>
            <p className={cn(lead, 'pt-2')}>{AUTH_COPY[mode].sub}</p>
          </div>
          <Card className="max-w-[460px] flex-[1_1_360px] !p-[26px] max-[760px]:basis-full"><SignInPanel mode={mode} onModeChange={setMode} /></Card>
        </div>
      </Part>
    </PublicFrame>
  );
}
