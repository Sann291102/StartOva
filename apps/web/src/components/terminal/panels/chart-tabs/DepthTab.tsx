import { DataUnavailable } from '@/components/research/DataUnavailable';

/**
 * Depth tab, shared by the chart panel and the standalone `DepthPanel`.
 *
 * StartOva's feed carries no order book, so the tab says so. It used to draw a
 * five-level ladder from constants written in this file, the same NIFTY-like
 * prices for every instrument. When a real order book is connected, it is read
 * here; until then no price appears.
 */
export function DepthTab() {
  return (
    <DataUnavailable
      className="m-3"
      title="Market depth is not available"
      reason="StartOva does not receive the order book for this instrument yet, so there are no buy and sell quantities to show."
    />
  );
}
