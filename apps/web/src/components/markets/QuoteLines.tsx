'use client';

import { useState } from 'react';
import { Button, Change, UiLink } from '@startova/ui';

export interface QuoteLine {
  key: string;
  name: string;
  under?: string | null;
  price: string;
  changePct: number | null;
  href?: string;
  onOpen?: () => void;
}
const STEP = 50;

/** A list for a phone: name and what it is, price and its move. Long lists come in steps. */
export function QuoteLines({ label, rows }: { label: string; rows: readonly QuoteLine[] }) {
  const [shown, setShown] = useState(STEP);
  return (
    <>
      <ul aria-label={label}>
        {rows.slice(0, shown).map((r) => {
          const inside = (
            <>
              <span className="min-w-0">
                <b className="block truncate text-[14px]">{r.name}</b>
                {r.under && <span className="block truncate text-[12px] text-muted">{r.under}</span>}
              </span>
              <span className="shrink-0 text-right">
                <b className="block text-[14px] tabular-nums">{r.price}</b>
                <Change value={r.changePct} className="block text-[12px]" />
              </span>
            </>
          );
          const line = 'flex min-h-[52px] w-full items-center justify-between gap-3 border-b border-border text-left text-text';
          return (
            <li key={r.key}>
              {r.href ? <UiLink href={r.href} className={line}>{inside}</UiLink> : !r.onOpen ? <div className={line}>{inside}</div> : <button type="button" onClick={r.onOpen} className={`${line} focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent`}>{inside}</button>}
            </li>
          );
        })}
      </ul>
      {rows.length > shown && <Button variant="outline" className="mt-3 w-full" onClick={() => setShown(shown + STEP)}>Show more, {rows.length - shown} left</Button>}
    </>
  );
}
