import { defineConfig } from 'vitest/config';

/**
 * market-data's first test runner.
 *
 * `include` is an allowlist, matching the convention `services/api`,
 * `services/sentinel` and `packages/ai-core` set: adding a suite is a deliberate
 * act, and this config can never start failing on code it was never scoped to
 * cover.
 *
 * Everything listed is pure — the reliability layer takes its clock, its
 * credential source and its upstream call as injected functions, so the whole
 * 2026-08-17 failure sequence is reproducible with no network, no database and
 * no Dhan account.
 */
export default defineConfig({
  test: {
    include: [
      // Daily-bar bucketing. Dhan stamps daily bars at IST midnight, so the
      // naive conversion filed every session one calendar day early and put
      // trading sessions on Sundays. Found by auditing the table, not by a
      // test — these are the assertions that would have caught it.
      'src/distribution/distribution.spec.ts',
      // Production never runs on invented prices.
      'src/registry.spec.ts',
      'src/providers/dhan/dhan-bar-bucket.spec.ts',
      // The 2026-08-17 Sentinel outage, as executable regressions: credential
      // lifecycle under Dhan's 24h regulatory cap, fault-vs-absence
      // classification, and the load bounding that stops one dead credential
      // becoming a metered-API retry storm.
      'src/providers/dhan/dhan-reliability.spec.ts',
      // The 2026-09-09 reconnect storm: every index reading 0.00 through a
      // live session because `onopen` reset the backoff, so a flapping socket
      // retried at the 1s floor forever and kept Dhan's rate limit engaged.
      'src/providers/dhan/dhan-reconnect.spec.ts',
      // The tradable universe. Two suites, both fixture-driven and offline:
      // the currency policy (every assertion is a wrong number that would
      // otherwise be shippable and plausible), and the three catalogue
      // adapters against the response shapes their vendors document.
      'src/universe/currency-policy.spec.ts',
      'src/universe/universe-catalogue.spec.ts',
      // What `lotSize` means on the MCX gold contracts. The comment above
      // those specs called it grams for months while the numbers counted 10 g
      // quote units — right numbers, wrong prose, nothing failing, and a
      // tenfold error for anyone reading the file to pick a contract.
      'src/universe/gold-contract-size.spec.ts',
      // The market-closed price invariant: real Dhan bytes -> parser -> last-
      // price store -> the projection the browser receives. Cover for the
      // defect where a closed exchange rendered every index card at 0.00,
      // and for the two places that zero came from.
      'src/quotes/last-price.spec.ts',
      // Which names, companies and F&O stocks the bridge carries: a mistake is a stock missing from every page.
      'src/quotes/names-by-security.spec.ts',
      'src/quotes/cash-wire.spec.ts',
      // Rate-limit backoff. The chart routes had no rate bounding at all —
      // UpstreamGuard bounds duplicate and concurrent reads, not the rate
      // across distinct keys, which is all a multi-symbol scan produces. Dhan
      // answered DH-904 repeatedly, and on the chain route warned that further
      // requests may result in the user being blocked. Clock-injected, so the
      // backoff and its cap are asserted without waiting.
      'src/providers/dhan/rate-limit-breaker.spec.ts',
      'src/providers/dhan/dhan-coordinator.spec.ts',
      // The 2026-12-08 rejected order: the breaker above shed a five-minute
      // expiry-list read, and the chain route answered "no strikes" without
      // consulting the warm chain it was holding — so a paper order was
      // refused as having no live price while the chart showed ₹94.45. These
      // assert both halves: that the retained chain IS served for a live
      // expiry, and the three conditions under which it must not be.
      'src/providers/dhan/degraded-chain.spec.ts',
      // 2026-12-25: Dhan answered 502 for hours and the option chain page was
      // empty. The listed expiries and the last chain sent do not depend on it.
      'src/providers/dhan/saved-chains.spec.ts',
      'src/providers/dhan/closing-chain.spec.ts',
      // The shareholding register's parser. The panel it fills showed a
      // hardcoded "Promoters 50.13%" for every company in the market, so the
      // failure being guarded against is not a crash but a plausible number
      // with nothing behind it. Most of the suite asserts a REFUSAL. Offline:
      // the bridge is a stubbed fetch, and the fixture is Dhan's own
      // documented sample — which sums to 91.30, not 100.
      'src/providers/fundamentals/dhan.ownership.spec.ts',
      // Research fundamentals from Dhan (owner decision 2026-12-23).
      'src/providers/fundamentals/dhan.fundamentals.spec.ts',
      // Session lifecycle clock + Indian scope + WS reconnect zero-duplicate verification
      'src/calendar/indian-session.spec.ts',
      // The venue clock the feed bridge asks per instrument per snapshot. It
      // built a time-zone formatter on every call, which stalled the bridge's
      // event loop for seconds at a time; same answers, built once.
      'src/calendar/venue-session.spec.ts',
      'src/providers/dhan/dhan-feed-reconnect.spec.ts',
      // Token lifecycle: advisory expiry, forced refresh, and swapping a renewed
      // token into the running WebSocket without a process restart.
      'src/providers/dhan/dhan-token-lifecycle.spec.ts',
      // Task 5: a half-open socket used to stay "connected" with no ticks until
      // someone restarted the bridge; and an over-limit subscribe stored the
      // refs before refusing, so every later subscribe and reconnect failed.
      'src/providers/dhan/dhan-feed-watchdog.spec.ts',
      // Task 5E: public /feed/candles with days 1-3650 made every value its own
      // metered Dhan call; requests now share a fixed set of windows.
      'src/providers/dhan/candle-window.spec.ts',
      // Task 5C: a failed scrip-master download used to stop the bridge from
      // starting at all; and on-demand option legs were never released.
      'src/providers/dhan/scrip-master-source.spec.ts',
      // Task 5D: the ingestor persists live quotes from the bridge rather than
      // a second Dhan socket; nothing but a real, new, live price is written.
      'src/providers/bridge/bridge-quote.feed.spec.ts',
      // Task 9B: the licensing switch. Delayed prices must never be served
      // younger than the delay, and a malformed setting must not go live.
      'src/display/display-policy.spec.ts',
      // Footprint: which side a trade was on, and every way volume could land on a
      // price it was not traded at (reconnect, opening auction, NSE against BSE).
      'src/footprint/footprint.spec.ts',
      'src/footprint/budget.spec.ts',
      'src/footprint/recorder.spec.ts',
      'src/footprint/catalogue.spec.ts',
      'src/footprint/plan.spec.ts',
      'src/footprint/collector.spec.ts',
      'src/footprint/evidence.spec.ts',
      'src/providers/dhan/dhan-footprint.spec.ts',
    ],
    environment: 'node',
    testTimeout: 5_000,
  },
});
