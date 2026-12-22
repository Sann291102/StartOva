import { NotBuiltYet } from '@/components/workspace-shells/NotBuiltYet';

export const metadata = { title: 'Backtesting — StartOva' };

/**
 * Backtesting has an engine on the server and no screen.
 *
 * `services/api/src/backtest` queues a run, replays it and reports metrics
 * behind `/backtests`; nothing in this app calls it. Until a real screen does,
 * this page shows no result, because a sample equity curve would look like one.
 */
export default function BacktestingPage() {
  return (
    <NotBuiltYet
      title="Backtesting"
      intent="Replay a strategy over historical market data and see what it would have done."
      status="You cannot run a backtest from the website yet. StartOva has a backtest engine on its server, but there is no screen for it. This page shows no results, not even sample ones."
      planned={[
        'Run a strategy over a date range of real historical candles',
        'Positions and margin worked out by the same code as your paper account',
        'Equity curve, drawdown, win rate, expectancy and per-trade detail',
        'Comparison of several runs side by side',
      ]}
      instead={[
        { href: '/intelligence', label: 'Intelligence', hint: 'Market structure and the agents’ reading, live' },
        { href: '/portfolio', label: 'Portfolio → Performance', hint: 'Realised performance of your paper account' },
        { href: '/research', label: 'Research', hint: 'Historical analysis of instruments and market structure' },
      ]}
    />
  );
}
