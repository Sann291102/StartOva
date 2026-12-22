'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { staggerContainerSlow, cardEntrance, withReducedMotion } from '@startova/ui';
import { DashboardHero } from './DashboardHero';
import { IndexOverview } from './IndexOverview';
import { MarketBreadth } from './MarketBreadth';
import { MarketOverview } from './MarketOverview';
import { MarketMovers } from './MarketMovers';
import { SectorHeatmap } from './SectorHeatmap';
import { TodaysTrades } from './TodaysTrades';
import { WatchlistWidget } from './WatchlistWidget';
import { MarketNews } from './MarketNews';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { FeedUnavailableNote } from '@/components/markets/FeedUnavailableNote';

/** A full-width band of the page: a hairline above, then its sections. */
const BAND = 'border-t border-border pt-5';

/**
 * MarketWorkspace: the Home page, as one continuous workspace (owner decision
 * 8 and Task 8: one terminal, few boxes).
 *
 * Top to bottom:
 *   1. the greeting with the market's state and the time of the newest price;
 *   2. the index strip;
 *   3. how many stocks rose and the movers | sectors, best to worst;
 *   4. the chart | the watchlist;
 *   5. market news | your paper trades today.
 *
 * Each band is separated by a hairline across the page, not wrapped in
 * cards. Nothing was removed: every widget the card grid had is here, the
 * chart keeps its asset tabs, ranges, line/candles toggle, expand and the
 * assistant registration, and two readings were added from data the page
 * already loads (breadth, most traded).
 *
 * Every number comes from the live feed or the API. When the feed is
 * unreachable the sections keep their names and show "—" with one notice;
 * they never fall back to made-up prices (audit P0, 2026-12-22).
 */
export function MarketWorkspace() {
  const reduce = useReducedMotion();
  const container = withReducedMotion(staggerContainerSlow, !!reduce);
  const item = withReducedMotion(cardEntrance, !!reduce);
  const { status } = useDhanLiveFeed();

  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={container}
      className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 lg:px-6"
    >
      <motion.div variants={item} className="space-y-3">
        <DashboardHero />
        <FeedUnavailableNote status={status} />
      </motion.div>

      <motion.div variants={item}>
        <IndexOverview />
      </motion.div>

      <motion.div variants={item} className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
        <div className="space-y-6">
          <MarketBreadth />
          <div className={BAND}>
            <MarketMovers />
          </div>
        </div>
        <div className="border-t border-border pt-5 lg:border-t-0 lg:pt-0">
          <SectorHeatmap />
        </div>
      </motion.div>

      {/* The chart measures its own height (ResizeObserver in MarketOverview)
          and fills the band; items-stretch lets the watchlist column set a
          floor without a hardcoded pixel height. */}
      <motion.div variants={item} className={`${BAND} grid grid-cols-1 items-stretch gap-x-10 gap-y-6 lg:grid-cols-3`}>
        <div className="lg:col-span-2">
          <MarketOverview />
        </div>
        <WatchlistWidget />
      </motion.div>

      <motion.div variants={item} className={`${BAND} grid grid-cols-1 items-start gap-x-10 gap-y-6 lg:grid-cols-3`}>
        <div className="lg:col-span-2">
          <MarketNews />
        </div>
        <TodaysTrades />
      </motion.div>
    </motion.div>
  );
}
