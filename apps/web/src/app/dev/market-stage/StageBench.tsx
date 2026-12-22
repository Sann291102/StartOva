'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { MarketStage, type MarketStageHandle } from '@/components/intelligence/stage/MarketStage';
import type { StageStock } from '@/lib/intelligence/stage/model';
import { testStocks, testTick } from './testData';
import { useFeedStocks } from './useFeedStocks';

declare global {
  interface Window {
    /** Read by the speed measurement; exists on this bench only. */
    __stage?: { replay(): boolean; stats(): unknown; load(ticksPerSecond: number): void };
  }
}

const FEED_WORDS: Record<string, string> = {
  loading: 'Connecting to the feed',
  live: 'Market open, live prices',
  closed: 'Market closed, last session prices',
  unreachable: 'Feed unreachable',
};

export function StageBench({ mode }: { mode: 'feed' | 'test' }) {
  const stage = useRef<MarketStageHandle>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [load, setLoad] = useState(0);
  const [test, setTest] = useState<{ stocks: StageStock[]; ticked: string[] }>({ stocks: [], ticked: [] });
  const feed = useFeedStocks(mode === 'feed');

  useEffect(() => {
    if (mode === 'test') setTest({ stocks: testStocks(), ticked: [] });
  }, [mode]);

  // Same cadence as the real bridge: it pushes a snapshot at most every 300 ms.
  useEffect(() => {
    if (mode !== 'test' || load <= 0) return;
    const t = setInterval(() => setTest((s) => testTick(s.stocks, Math.round(load * 0.3))), 300);
    return () => clearInterval(t);
  }, [mode, load]);

  useEffect(() => {
    window.__stage = { replay: () => stage.current?.replay() ?? false, stats: () => stage.current?.stats(), load: setLoad };
    return () => {
      delete window.__stage;
    };
  }, []);

  const { stocks, ticked } = mode === 'test' ? test : feed;
  const hasHistory = stocks.some((s) => s.path);
  const matches = useMemo(() => {
    const q = query.trim().toUpperCase();
    return q ? new Set(stocks.filter((s) => s.symbol.startsWith(q) || s.name.toUpperCase().includes(q)).map((s) => s.symbol)) : null;
    // Symbols and names do not change with a tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, stocks.length]);

  // Draw the session once when its history first arrives.
  const played = useRef(false);
  useEffect(() => {
    if (!hasHistory || played.current) return;
    played.current = true;
    stage.current?.replay();
  }, [hasHistory]);

  const dark = theme === 'dark';
  const control = `h-9 rounded border px-3 text-sm ${dark ? 'border-white/25 bg-transparent' : 'border-black/20 bg-white'}`;
  return (
    <div className="fixed inset-0 z-50 flex flex-col" style={{ background: dark ? '#0b100e' : '#fbfcfc', color: dark ? '#eef3f0' : '#101715' }}>
      <header className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
        <input id="stage-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${stocks.length} stocks`} aria-label="Search stocks" className={`${control} w-56`} />
        <button type="button" className={`${control} disabled:opacity-50`} disabled={!hasHistory} onClick={() => stage.current?.replay()}>
          Replay session
        </button>
        <button type="button" className={control} onClick={() => setTheme(dark ? 'light' : 'dark')}>
          {dark ? 'Light' : 'Dark'}
        </button>
        {picked && <span data-testid="stage-picked">Selected: {picked}</span>}
        <span className="ml-auto" data-testid="stage-source">
          {mode === 'test' ? (
            <strong className="rounded bg-[#b45309] px-2 py-1 text-white">TEST DATA, not market prices</strong>
          ) : (
            <>
              {FEED_WORDS[feed.status] ?? feed.status}
              {feed.session ? ` · session ${feed.session}` : ''} · {stocks.length} stocks{feed.excluded ? `, ${feed.excluded} without a price this session` : ''}
              {feed.history.status === 'loading' && feed.history.read > 0 ? ` · reading candles ${feed.history.read}` : ''}
              {feed.history.status === 'ready' ? ` · candles for ${feed.history.read}` : ''}
            </>
          )}
        </span>
      </header>
      {mode === 'feed' && feed.history.status === 'unavailable' && (
        <p role="status" data-testid="stage-no-history" className="bg-[#b45309] px-3 py-1.5 text-sm text-white">
          Today&apos;s paths, volume profiles and card candles are not shown: {feed.history.reason}. Positions, ranks and day ranges below are real.
        </p>
      )}
      <div className="min-h-0 flex-1">
        <MarketStage ref={stage} stocks={stocks} ticked={ticked} theme={theme} matches={matches} onOpen={setPicked} />
      </div>
    </div>
  );
}
