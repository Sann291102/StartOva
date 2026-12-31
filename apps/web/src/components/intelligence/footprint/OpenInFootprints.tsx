'use client';

import { useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@startova/ui';
import { useFootprintAccess, useFootprintOffered, useOpenFootprint, type ChartTime, type FootprintAsk } from '@/lib/intelligence/footprint/api';
import { footprintHref } from '@/lib/intelligence/footprint/open';
import { useSessionStore } from '@/lib/store/sessionStore';

/**
 * Takes the instrument of a chart into Footprints, with its candle time. The server
 * finds it from what the chart shows and starts its recording where it may; only then
 * the page changes, so nobody arrives at an empty one. A person without StartOva
 * Intelligence comes to the page that shows what it is; a server without footprints has
 * no button.
 */
export function OpenInFootprints({ ask, time, off }: { /** What the chart shows. Null: a contract whose expiry is not known. */ ask: FootprintAsk | null; time: ChartTime; /** The chart itself is not there yet. */ off?: boolean }) {
  const signedIn = useSessionStore((s) => !!s.user);
  const access = useFootprintAccess(signedIn).data;
  // Somebody without the pass is led to the offer only where there is a view to offer.
  const offered = useFootprintOffered(access?.available === false && access.reason === 'subscription').data?.offered;
  const router = useRouter();
  const open = useOpenFootprint();
  // Two presses in one moment are one request: the state of the button follows a little later.
  const sending = useRef(false);
  if (!access || (!access.available && !offered)) return null;

  const press = async () => {
    if (!access.available) { router.push('/intelligence'); return; }
    if (sending.current || !ask) return;
    sending.current = true;
    try {
      const opened = await open.mutateAsync({ ...ask, time });
      router.push(footprintHref(opened.key, time));
    } catch { /* the reason stands beside the button */ } finally {
      sending.current = false;
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="open-footprints">
      <Button variant="outline" className="!border-accent !text-accent" onClick={() => void press()} disabled={off || open.isPending || !ask} aria-busy={open.isPending} title={ask ? 'Sold and bought volume at each price of this chart' : 'The expiry of this contract is not known.'}>
        {open.isPending ? 'Opening…' : open.isError ? 'Try again: Open in Footprints' : 'Open in Footprints'}
      </Button>
      {open.isError && <span role="alert" className="max-w-[46ch] text-[12px] text-down-text" data-testid="open-footprints-error">{open.error.message}</span>}
    </span>
  );
}
