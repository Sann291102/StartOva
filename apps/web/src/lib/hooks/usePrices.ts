import { useDhanLiveFeed } from './useDhanLiveFeed';

/**
 * The feed for the pages. It keeps its last answer after the connection is lost;
 * here those prices are gone, so that no page can show an old one as today's.
 */
export function usePrices(): ReturnType<typeof useDhanLiveFeed> {
  const feed = useDhanLiveFeed();
  return feed.status === 'unreachable' ? { ...feed, quotes: null, stocks: null, etfs: null, commodities: null, sectors: null } : feed;
}
