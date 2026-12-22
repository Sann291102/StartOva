'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { MarketStage, type MarketStageHandle } from '@/components/intelligence/stage/MarketStage';
import { ApiError } from '@/lib/api';
import { useIntelligenceLive } from '@/lib/intelligence/live';
import type { StageStock } from '@/lib/intelligence/stage/model';
import { missingHistory } from '@/lib/intelligence/stage/response';
import { useStage } from '@/lib/intelligence/stage/useStage';
import { testStocks, testTick } from './testData';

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

function errorWords(err: unknown): string {
  if (err instanceof ApiError && err.status === 401) return 'Sign in at the home page first, then open this page again.';
  if (err instanceof ApiError && err.status === 403) return 'This account has no Intelligence access.';
  return 'The stage could not be read from the API.';
}

export function StageBench({ mode }: { mode: 'stage' | 'test' }) {
  const stage = useRef<MarketStageHandle>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [load, setLoad] = useState(0);
  const [test, setTest] = useState<{ stocks: StageStock[]; ticked: string[] }>({ stocks: [], ticked: [] });
  const [cards, setCards] = useState<string[]>([]);
  const real = useStage(mode === 'stage', cards);
  useIntelligenceLive(mode === 'stage' && real.response?.status === 'ok');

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

  const { stocks, ticked } = mode === 'test' ? test : real;
  const res = real.response;
  const problem = mode === 'test' ? null : real.error ? errorWords(real.error) : res && res.status !== 'ok' ? 'Market data is not available right now.' : missingHistory(res);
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
              {FEED_WORDS[real.feedStatus] ?? real.feedStatus}
              {res?.status === 'ok' && ` · session ${res.session} · ${res.stocks.length} stocks · paths for ${res.scan.withHistory}`}
            </>
          )}
        </span>
      </header>
      {problem && (
        <p role="status" data-testid="stage-problem" className="bg-[#b45309] px-3 py-1.5 text-sm text-white">
          {problem}
        </p>
      )}
      <div className="min-h-0 flex-1">
        <MarketStage ref={stage} stocks={stocks} ticked={ticked} theme={theme} matches={matches} onOpen={setPicked} onCards={setCards} />
      </div>
    </div>
  );
}
