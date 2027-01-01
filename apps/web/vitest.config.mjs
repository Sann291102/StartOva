import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * Tests for the web app's build-time security configuration and pure helpers.
 *
 * Scoped, like services/api's config, to an explicit allowlist rather than a glob
 * — this is not a general test setup for the frontend, and it must not start
 * collecting component tests by accident.
 *
 * What belongs here: pure `.mjs` modules that `next.config.mjs` consumes, where a
 * mistake is a security exposure rather than a rendering bug. The feed proxy
 * allowlist is the first of those — it is the only thing standing between an
 * unauthenticated bridge and the public internet, so it gets asserted rather
 * than eyeballed. Framework-free `src/**` helpers that run in a node
 * environment belong here too.
 *
 * The allowlist previously named only the feed-proxy spec, which meant
 * `npm test -w @startova/web` silently skipped `src/lib/sentinel/optionChain.test.ts`
 * — the file existed, passed, and gated nothing, because reaching it required
 * knowing that a second script (`test:sentinel`) existed. Both are named
 * explicitly now, so the default `test` script reports on everything that
 * exists. `vitest.sentinel.config.mjs` is retained for focused runs of just the
 * Sentinel helpers and still works unchanged.
 *
 * The `@` alias is resolved here because those helpers import through it, the
 * same way the app does.
 *
 * `vitest` itself is not a dependency of apps/web: it is hoisted to the
 * workspace root by npm workspaces (declared by services/api), which is why
 * `npm test -w @startova/web` works without adding a second copy.
 */
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: [
      // The /feed proxy allowlist — the boundary in front of an unauthenticated bridge.
      'feed-proxy-routes.spec.mjs',
      'src/lib/backtests.test.ts',
      'src/lib/markets/indexHistory.test.ts',
      // The estimated option price: on expiry day it must fall with the hours, not stand still.
      'src/lib/black-scholes.test.ts',
      // Which device features our pages may use.
      'security-headers.spec.mjs',
      // The footer link registry. Same rule as the line above: a mistake here
      // is an exposure, not a rendering bug. It fails the build on an external
      // URL nobody verified (the audit found a plausible-looking Instagram
      // handle that belongs to a DIFFERENT financial company), on a footer link
      // into the auth wall, on a legal page that is not publicly reachable, and
      // on a landing anchor that no section declares any more.
      'src/lib/footer/links.test.ts',
      // PR D (2026-12-21): the customer Sentinel workspace's component tests were archived
      // privately with the workspace; the helpers that remain keep their tests here.
      // Option-chain strike selection and formatting: pure, no DOM.
      'src/lib/sentinel/**/*.test.ts',
      // The paper account: own stop and exit, lines on the chart, what is sent and what is said.
      'src/lib/account/account.test.ts',
      // Messages by day, their links, and the value of a price alert.
      'src/lib/alerts.test.ts',
      // The assistant's utterance resolver. Belongs under the "a mistake here is
      // an exposure, not a rendering bug" rule above: this grammar decides
      // whether "should I buy NIFTY at this price" is answered with a number or
      // refused, and it is pure and framework-free by design (types.ts).
      'src/lib/assistant/**/*.test.ts',
      // The line under Tara's input reads only what GET /ai/usage counted.
      'src/lib/query/useAiUsage.test.ts',
      // No screen imports lib/mock/*: invented prices must not come back as a
      // fallback when the live feed is unreachable (audit P0, 2026-12-22).
      'src/lib/no-fabricated-data.test.ts',
      // The Depth tab says there is no order book, and shows no price.
      'src/components/terminal/panels/chart-tabs/DepthTab.test.tsx',
      // Option expiries come only from Dhan's list; no invented expiry resolves.
      'src/lib/options/expiry.test.ts',
      // The instrument catalog and resolver. Two failure modes, both silent:
      // an instrument that drops out of the catalog stops being nameable by
      // the assistant entirely (which is how "open crypto" came to be answered
      // with a sentence about the analysis engine), and a `chartSurface` that
      // overstates what a venue supports makes the agent promise a timeframe
      // it cannot set. The crypto/FX/US lists here MIRROR constants in
      // services/api/src/crypto, so they are compared rather than trusted.
      'src/lib/instruments/**/*.test.ts',
      // Active pricing — a drifted price is a billing incident with a UI in
      // front of it, and the withdrawn annual term must stay withdrawn.
      'src/lib/pricing.test.ts',
      // The pre-paint session decision. Regression cover for the middleware
      // redirect loop that rendered a blank page after every server start.
      'src/lib/session-redirect.test.ts',
      // A page opened through a tunnel must never call the visitor's localhost.
      'src/lib/public-base.test.ts',
      // Voice selection and speech text — the parts testable without audio.
      'src/lib/assistant/voice-output.test.ts',
      // Explain-questions must never resolve to navigation.
      'src/lib/assistant/concepts.test.ts',
      // Which pages the sidebar offers, and where the removed ones now send
      // people. Same rule as the entries above: a page that drops out of
      // nav-config with no alias behind it loses its name in the search
      // palette and in the assistant at the same time, silently.
      'src/components/shell/nav-config.test.ts',
      // Institutional data. Two boundaries in one file: a judgement question
      // that names FIIs must not be answered with a flow number, and the
      // action the agent emits carries an ASK and never a destination — the
      // reason "the agent can reach NSE" is not "the agent can make this
      // server fetch anything".
      'src/lib/assistant/flows.test.ts',
      // Per-tab session isolation. Regression cover for "every tab shows
      // whoever logged in last" — the credential's storage scope is the fix,
      // so it is asserted rather than eyeballed.
      'src/lib/session-storage.test.ts',
      // The routing cookie's two repair directions. The missing one let a
      // `tw_auth` that outlived its token admit a signed-out browser to the
      // workspace for the cookie's full 30 days — reported as "localhost skips
      // the landing page but the tunnel URL doesn't", because a cookie jar is
      // per-origin and the split therefore looks environmental.
      'src/lib/auth-hint.test.ts',
      // The forming candle. Regression cover for a chart whose last-price line
      // sat at yesterday's close while the card beside it showed today's price.
      'src/lib/hooks/liveCandle.test.ts',
      // The one price stream of every page: it must come back by itself after the price service restarts.
      'src/lib/hooks/useDhanLiveFeed.test.ts',
      // The research render path. Every failure mode here is a number on a
      // fundamental-research page that no provider produced — an absent metric
      // rendered as 0, a half-known range shown as a range, a derived figure
      // presented as reported, a balance sheet whose discrepancy is hidden.
      // The page this replaced shipped exactly that class of defect as
      // constants, which is why the assertions lead with the absent cases.
      'src/components/research/**/*.test.tsx',
      // Chart drawing geometry. Every failure mode here paints a *plausible*
      // annotation stating a price level that was never detected, so the
      // placement rules are asserted rather than eyeballed.
      'src/lib/charts/drawings.test.ts',
      // Vela Charts adapters (timeframe mapping, weekly aggregation, option
      // ticker round-trip, persistence scoping, shortcut focus guard, zero-price
      // customer M5 marker mapping).
      'src/lib/charts/vela/*.test.ts',
      // The footprint: rows that lose no share, the imbalance rule, the marked price.
      'src/lib/intelligence/footprint/*.test.ts',
      // Fair value gap detection. Three-bar arithmetic with one right answer,
      // and the failure modes (a gap mitigated by the candle that created it,
      // a bearish gap tested with the bullish rule) look correct on screen.
      'src/lib/charts/fvg.test.ts',
      // Support and resistance: what turned price on screen, and what was closed through.
      'src/lib/charts/levels.test.ts',
      'src/lib/charts/levelDrawings.test.ts',
      // What Tara says about her own drawings stands on these records.
      'src/lib/charts/records.test.ts',
      'src/lib/charts/reading.test.ts',
      // The bot's reasoning, mapped onto bars. Same rule as the two specs
      // above, with a sharper edge: lightweight-charts silently DROPS a marker
      // whose time has no bar, so an unsnapped decision renders nothing — and
      // a chart showing no decisions is indistinguishable from a bot that made
      // none, which is the one conclusion this surface exists to make
      // trustworthy. Also pins that an out-of-range decision is dropped rather
      // than clamped onto the left edge as a flurry that never happened.
      'src/lib/charts/strategyAnnotations.test.ts',
      // Measurements -> drawings, and the one sentence Tara says about them.
      // The sentence is here rather than treated as copy because it is the
      // only part of a run most users read, and it carried the gap this file
      // exists to close: a run whose own evidence test concluded nothing was
      // summarised as "Grouped at the standard tolerance", which reads as an
      // ordinary result. On real crypto bars that was 31 charts out of 35.
      'src/lib/charts/indicatorDrawings.test.ts',
      // What the applied-layers panel says is on the chart. Here for the same
      // reason as the summary above: the failure is a confident sentence over a
      // chart that disagrees with it — "Support & resistance applied" above a
      // chart with no levels, after a refusal cleared its own source or a
      // series-key change dropped every drawing. The list is derived from the
      // drawings precisely so that cannot happen, and these assertions are what
      // keep it derived rather than quietly replaced by a stored copy.
      'src/lib/charts/appliedLayers.test.ts',
      'src/lib/charts/motion/*.test.ts',
      'src/lib/charts/studies/*.test.ts',
      // Vendor symbol -> TradingView symbol for the crypto/FX venues. Squarely
      // in this file's "a mistake is an exposure, not a rendering bug" rule: a
      // wrong prefix points the embedded chart at a different exchange from the
      // one the board is quoting, and because the widget renders in a
      // cross-origin iframe there is nothing that can detect the mismatch at
      // runtime. It draws a plausible chart of the wrong market.
      'src/lib/markets/tradingViewSymbols.test.ts',
      // StartOva Intelligence: quote freshness, IST session phase, the rail and
      // agent maps. A wrong freshness rule would label a stale or simulated
      // price as live, which is the one thing that screen promises not to do.
      'src/lib/intelligence/model.test.ts',
      // Milestone 5: chart markers (pure).
      'src/lib/intelligence/chart.test.ts',
      // M6 live push: SSE parsing, backoff, which panels each notice re-reads.
      'src/lib/intelligence/live.test.ts',
      // The page before buying: what its sample pictures claim is what the engine finds in them.
      'src/lib/intelligence/offer/*.test.ts',
      'src/components/intelligence/offer/*.test.tsx',
      'src/components/intelligence/new/*.test.tsx',
      // Market stage: slots, gaps, volume split, ranking and panel geometry.
      'src/lib/intelligence/stage/stage.test.ts',
      'src/lib/intelligence/stage/day.test.ts',
      'src/lib/intelligence/stage/arrival.test.ts',
      'src/lib/intelligence/stage/flow.test.ts',
      'src/lib/intelligence/stage/bar.test.ts',
      'src/lib/intelligence/stage/peek.test.ts',
      'src/lib/intelligence/stage/response.test.ts',
      'src/lib/intelligence/stage/filter.test.ts',
      'src/lib/intelligence/motion/model.test.ts',
      // The last leg of the market-data path: a bridge quote -> the strings a
      // card renders. Cover for the reported defect where a closed market
      // showed every index at 0.00, and for the `?? 0` reflex that caused it —
      // an unknown price is "—" here, never a number. The backend half of the
      // same path is packages/market-data/src/quotes/last-price.spec.ts.
      'src/lib/markets/quoteDisplay.test.ts',
      'src/lib/markets/homeSummary.test.ts',
      // Task 9B: the words a customer sees about the price source and delay.
      'src/lib/markets/daily.test.ts',
      'src/lib/markets/markets.test.ts',
      // The sector map: one colour rule, old and missing prices, the sector figure, every stock drawn.
      'src/lib/markets/tone.test.tsx',
      'src/components/research/new/research.test.tsx',
      'src/lib/markets/displayLabel.test.ts',
      // Chart-detection routing. Pins the collision between "mark the fair
      // value gaps" (draw) and "what is a fair value gap" (explain), which
      // reach the same matcher with the same words.
      'src/lib/assistant/detect.test.ts',
      // The auth screen's mode. Regression cover for a panel that offered to
      // create an account above a sign-in form: the heading and the form are
      // now driven by one value, and this pins the copy pairs and the URL
      // parsing that picks between them. It also pins the failure messages
      // `api()` produces, because "API request failed" — one sentence for a
      // wrong password, a mistyped API URL and a dead upstream — is how that
      // screen reported every one of those.
      'src/lib/auth-mode.test.ts',
      // Customer sentences: no configuration names, no untrue claims.
      'src/lib/auth-error.test.ts',
      'src/lib/customer-texts.test.tsx',
      // The live position mark. Pure arithmetic, and every way it can be wrong
      // is a plausible-looking number on a trading screen: a short read the
      // wrong way round, a dailyPnl recomputed instead of shifted, or a row
      // marked to the 0 the feed emits for an unpriced leg — which renders a
      // live position as a total loss.
      'src/lib/live/*.test.ts',
      // Who stays signed in when the server is away.
      'src/lib/store/*.test.ts',
      // One product name in everything a customer reads.
      'src/lib/product-name.test.ts',
      // The old look only shrinks; a page marked new has none of it.
      'src/lib/design-migration.test.ts',
      // Sign-in: where people are sent on, which token a tab uses, and the sample picture.
      'src/lib/public-pages.test.ts',
      // The frame around every page: rules in words, plan, price line, open menu entry.
      'src/lib/rules.test.ts',
      'src/lib/store/forgetPerson.test.ts',
      'src/lib/renewal.test.ts',
      'src/lib/legal/plan-texts.test.ts',
      'src/lib/storage-migration.test.ts',
      // The order ticket's lot size: a time limit, and never a guessed lot.
      'src/lib/orders/*.test.ts',
      // The Trade page: its address, its layouts and what a contract is made of.
      'src/lib/trade/*.test.ts',
      // Wake-word matching and speech text preparation: pure, no DOM. The
      // matcher's false-positive behaviour is the thing worth asserting — a
      // wake word that fires on ordinary speech is worse than none.
      'src/lib/voice/**/*.test.ts',
      // Learning v2 (Task 4C/4D): illustrations are labelled and axis-free, so a
      // synthetic chart can never be read as market data; historical examples
      // name their instrument, dates and source; and the quiz input parser
      // refuses ambiguous numbers rather than grading a guess.
      'src/components/learning-v2/**/*.test.tsx',
      // Every lesson has its own drawing, in the colours of the theme.
      'src/components/learning/new/*.test.tsx',
      'src/lib/learning-v2/**/*.test.ts',
    ],
    environment: 'node',
    // The strategy components are rendered with renderToStaticMarkup, which
    // needs the automatic JSX runtime — esbuild otherwise emits React.createElement
    // calls into files that never import React.
    testTimeout: 5_000,
  },
});
