'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { staggerContainerSlow, cardEntrance, withReducedMotion } from '@startova/ui';
import { DashboardHero } from './DashboardHero';
import { IndexOverview } from './IndexOverview';
import { MarketOverview } from './MarketOverview';
import { MarketMovers } from './MarketMovers';
import { SectorHeatmap } from './SectorHeatmap';
import { TodaysTrades } from './TodaysTrades';
import { WatchlistWidget } from './WatchlistWidget';
import { MarketNews } from './MarketNews';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { FeedUnavailableNote } from '@/components/markets/FeedUnavailableNote';

/**
 * MarketWorkspace: the Home page. Hero greeting with the live NIFTY card, the
 * index strip, a Market Overview chart paired with the Watchlist, then a
 * Market Movers / Sector Heatmap / Today's Trades row paired with Market News.
 *
 * Every number on this page comes from the live feed or the API. When the
 * feed is unreachable the cards keep their names and show "—" with a notice;
 * they never fall back to made-up prices (audit P0, 2026-12-22).
 *
 * The "Market Alerts" card was removed: no alerts feed exists, so it only
 * ever showed a hardcoded list. The six widgets that were no longer rendered
 * (global and commodity markets, trending stocks, economic calendar, quick
 * links, the fuller portfolio card) were deleted after checking nothing
 * imported them; git history keeps them.
 */
export function MarketWorkspace() {
  const reduce = useReducedMotion();
  const container = withReducedMotion(staggerContainerSlow, !!reduce);
  const item = withReducedMotion(cardEntrance, !!reduce);
  // One notice for the whole page when the feed is unreachable; the cards
  // themselves show only names and "—".
  const { status } = useDhanLiveFeed();

  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={container}
      className="mx-auto max-w-[1440px] space-y-4 p-4"
    >
      <motion.div variants={item}>
        <DashboardHero />
      </motion.div>

      <FeedUnavailableNote status={status} />

      <motion.div variants={item}>
        <IndexOverview />
      </motion.div>

      {/* Row 1 — Market Overview paired with the Watchlist.
          NOT items-start: the two columns stretch to match each other, and
          MarketOverview measures its own stretched cell height at runtime
          (ResizeObserver, see MarketOverview.tsx) to size its chart exactly
          to it. A hardcoded pixel height here previously only matched at one
          specific viewport width — Watchlist row text wraps
          differently at other widths, so a fixed chart height drifted out of
          alignment with them. */}
      <motion.div variants={item} className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <MarketOverview />
        </div>
        <div className="space-y-4">
          <WatchlistWidget />
        </div>
      </motion.div>

      {/* Row 2 — Market Movers/Sector Heatmap/Today's Trades paired with
          Market News, matching the reference's second row exactly (News
          sits beside this row, not stacked under the Watchlist).
          The inner three (Movers/Heatmap/Trades) deliberately do NOT use
          items-start: their natural heights are already close, so the
          default stretch gives them even, aligned bottoms instead of a
          ragged row — unlike the chart-vs-rail pairing above, where
          stretching would have opened a large dead-space gap. */}
      <motion.div variants={item} className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:col-span-2">
          <MarketMovers />
          <SectorHeatmap />
          <TodaysTrades />
        </div>
        <MarketNews />
      </motion.div>
    </motion.div>
  );
}
