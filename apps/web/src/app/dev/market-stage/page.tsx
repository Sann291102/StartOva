import { notFound } from 'next/navigation';
import { StageBench } from './StageBench';

/**
 * Dev-only bench for the Intelligence market stage (phase 1, rendering proof).
 *
 * `?data=feed` (default) reads the live-feed bridge: real quotes, and real
 * 5-minute candles when the bridge can serve them. `?data=test` draws
 * generated TEST DATA, labelled on screen, to measure drawing speed when
 * there is no candle history. The two never mix.
 *
 * Gated here and in proxy.ts, like every page under /dev.
 */
export default async function MarketStageBench({ searchParams }: { searchParams: Promise<{ data?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { data } = await searchParams;
  return <StageBench mode={data === 'test' ? 'test' : 'feed'} />;
}
