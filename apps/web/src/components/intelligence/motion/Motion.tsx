'use client';

import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Skeleton, Tag, Unavailable, cn } from '@startova/ui';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { useLiveState } from '@/lib/intelligence/live';
import { useMotion } from '@/lib/intelligence/motion/api';
import { clockOf, type MotionOk } from '@/lib/intelligence/motion/model';
import { useCalmValue } from '../new/useStageDay';
import { Busy } from './Busy';
import { Calm } from './Calm';
import { Clock } from './Clock';
import { Money } from './Money';
import { OpeningRange } from './OpeningRange';
import { Tide } from './Tide';
import type { PictureProps } from './parts';

const PICTURES = [['money', 'Money today'], ['clock', 'Breakout clock'], ['opening', 'Opening range'], ['now', 'Moving now'], ['tide', 'Tide'], ['calm', 'Calm and restless']] as const;
type Picture = (typeof PICTURES)[number][0];
/** Prices move several times a second. The pictures follow them in steps a person can read. */
const STEP_MS = 2_000;

const dayWords = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/**
 * "In motion": six pictures of the market (boards "Markets-River", "-Clock", "-Pulse", "-Tide",
 * "-Waves" and the opening range). A thing moves only because a real number changed, or because a
 * person plays the day again. With less motion asked for everything stands finished.
 */
export function Motion({ phone, dark, onOpen }: { phone: boolean; dark: boolean; onOpen: (symbol: string) => void }) {
  const [params, set] = useAddress();
  const part: Picture = PICTURES.find(([p]) => p === params.get('part'))?.[0] ?? 'money';
  const q = useMotion(part !== 'calm');
  const state = useLiveState();
  const feed = usePrices();
  const quotes = useCalmValue(feed.stocks, STEP_MS);
  const data = q.data?.status === 'ok' ? q.data : null;
  // A live price counts only when it belongs to the day of the picture.
  const prices = useMemo(() => new Map((quotes ?? []).flatMap((s) => (data && s.session === data.session && s.ltp ? [[s.symbol, s.ltp] as const] : []))), [quotes, data]);
  const priceOf = useMemo(() => (symbol: string) => prices.get(symbol), [prices]);
  const live = !!data && data.marketOpen && data.sessionLive && !data.stale && prices.size > 0 && state.feed !== 'stale' && state.feed !== 'unavailable';

  // On a phone the names do not fit side by side: the chosen one is brought into sight.
  const names = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = names.current;
    const on = nav?.querySelector<HTMLElement>('[aria-current]');
    if (nav && on) nav.scrollLeft = on.offsetLeft - nav.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  }, [part]);

  let body: ReactNode;
  if (part === 'calm') body = <Calm phone={phone} onOpen={onOpen} />;
  else if (q.isPending) body = <Skeleton className="h-[520px] w-full" />;
  else if (!q.data) body = <Unavailable className="py-6" reason="This picture cannot be loaded right now. Nothing is drawn in its place." onRetry={() => void q.refetch()} busy={q.isFetching} />;
  else if (q.data.status === 'disabled') body = <p className="py-6 text-[14px]" data-testid="motion-disabled">The market is not shown here at the moment.</p>;
  else if (!data) body = <Unavailable className="py-6" reason="There are no prices for the stocks right now. Nothing is drawn in their place." onRetry={() => void q.refetch()} busy={q.isFetching} />;
  else if (data.asOf === null || data.stocks.length === 0) body = <Nothing data={data} />;
  else body = <Shown part={part} data={data} priceOf={priceOf} live={live} phone={phone} dark={dark} onOpen={onOpen} />;

  return (
    <div data-testid="intel-motion" data-part={part} data-live={live} data-as-of={data?.asOf ?? ''} className="px-1 pb-10">
      <div className="flex flex-wrap items-center gap-x-6 border-b border-border2">
        <nav ref={names} aria-label="Moving pictures" className="flex gap-5 overflow-x-auto">
          {PICTURES.map(([p, label]) => (
            <a
              key={p} href={`/intelligence?view=motion&part=${p}`} aria-current={p === part ? 'page' : undefined}
              onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); set({ part: p, stock: null, opening: null }, true); }}
              className={cn('-mb-px shrink-0 whitespace-nowrap border-b-2 py-2 text-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-[760px]:py-3', p === part ? 'border-accent font-semibold' : 'border-transparent text-muted hover:text-text')}
            >{label}</a>
          ))}
        </nav>
        {data && data.asOf !== null && part !== 'calm' && (
          <span className="ml-auto py-1.5 text-[13px] text-muted" data-testid="motion-when">
            {data.sessionLive && data.marketOpen ? <>Until the candle of {clockOf(data.asOf + 1)}{live ? ', prices live' : ''}</> : <>{dayWords(data.session)}, until {clockOf(data.asOf + 1)}</>}
          </span>
        )}
      </div>
      {data && part !== 'calm' && <Late data={data} />}
      <div className="pt-4">{body}</div>
      <p className="pt-7 text-[12px] text-muted">Facts from closed candles, not a forecast and no advice. Paper only, no live broker orders.</p>
    </div>
  );
}

function Shown({ part, ...p }: PictureProps & { part: Exclude<Picture, 'calm'> }) {
  switch (part) {
    case 'money': return <Money {...p} />;
    case 'clock': return <Clock {...p} />;
    case 'opening': return <OpeningRange {...p} />;
    case 'now': return <Busy {...p} />;
    case 'tide': return <Tide {...p} />;
  }
}

/** Before the first candle of the day, or without the scan that stores them. */
function Nothing({ data }: { data: MotionOk }) {
  return (
    <div className="max-w-[72ch] py-10 text-[14px]" data-testid="motion-nothing">
      <p className="font-semibold">{data.scan.enabled ? 'No candle of this day yet' : 'The candles are not collected on this server'}</p>
      <p className="pt-1 text-muted">{!data.scan.enabled ? 'The structure scan is switched off, and the pictures are made from the candles it stores.' : data.scan.paused ? 'The scan is paused until the market-data login is renewed. It goes on by itself.' : 'The first candle closes at 09:20. The pictures start a little later, when the scan has read the stocks.'}</p>
    </div>
  );
}

/** Said whenever the pictures are older than they should be, or hold only a part of the stocks. */
function Late({ data }: { data: MotionOk }) {
  const all = data.stocks.length + data.left.length;
  const minute = new Date(Date.now() + 330 * 60_000);
  const closed = Math.min(75, Math.floor((minute.getUTCHours() * 60 + minute.getUTCMinutes() - 555) / 5));
  const behind = data.marketOpen && data.sessionLive && data.asOf !== null ? closed - (data.asOf + 1) : 0;
  const words = [
    data.scan.paused && 'The scan is paused until the market-data login is renewed.',
    behind > 3 && `No newer candles since ${clockOf(data.asOf! + 1)}. The pictures stand still until they come again.`,
    data.left.length > all * 0.1 && data.stocks.length > 0 && `Only ${data.stocks.length} of ${all} stocks have been read for this day.`,
  ].filter(Boolean);
  if (words.length === 0) return null;
  return <p role="status" data-testid="motion-late" className="stage-amber mt-2 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber"><Tag tone="amber" className="mr-2">Not up to date</Tag>{words.join(' ')}</p>;
}
