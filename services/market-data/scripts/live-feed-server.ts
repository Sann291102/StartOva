import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';
loadEnv({ path: resolve(__dirname, '../../../.env') }); // root .env — see .env.example
import * as http from 'node:http';
import * as WS from 'ws';
const WebSocket = (WS as any).default || (WS as any).WebSocket || WS;
import { readFileSync, mkdirSync, writeFileSync, renameSync, openSync, fstatSync, closeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { dirname } from 'node:path';
import {
  DhanCredential,
  DhanMarketFeed,
  candleFetchDays,
  ClosingChains,
  closeOf,
  ContractExpiries,
  type DailyBars,
  lastCloseBefore,
  nearestStrikes,
  loadScripMasterCsv,
  OptionLegLedger,
  DEFAULT_SILENCE_TIMEOUT_MS,
  attachPingSignal,
  type FeedLiveness,
  DhanRequestCoordinator,
  DhanUpstreamError,
  LastPriceStore,
  MarketTick,
  UpstreamGuard,
  WebSocketLike,
  classifyDhanFault,
  decideDegradedChain,
  describeDegradedChain,
  endpointFamily,
  type DhanEndpointFamily,
  isBrokerAddressable,
  isValidPrice,
  isVenueOpen,
  parseScripMaster,
  readEnvFile,
  decodeDhanTokenExpiry,
  indianMarketState,
  minutesUntil,
  isShareRow,
  namesBySecurity,
  shareStoredPrices,
  CASH_FIELDS,
  cashRow,
  lastSessionFromDailyBars,
  newestCashMs,
  stocksWithFutures,
  previousCloseFromDailyBars,
  SavedChains,
  toQuoteView,
  venueForExchangeSegment,
  type PriceSource,
  type ResolvedCredential,
  type ScripMasterRow,
  DistributionStats,
  TickClock,
  bridgeHealth,
  publicBridgeStatus,
  consumerOf,
  routeOf,
  DelayedSnapshotBuffer,
  displayStamp,
  loadDisplayPolicy,
  newestQuoteMs,
  trimCandlesForDelay,
} from '@startova/market-data';
import {
  describeExpiryResolution,
  liveExpiries,
  normaliseExpiry,
  resolveActiveExpiry,
  tradingDateIso,
  type ExpiryResolution,
} from '@startova/types';
// The at-rest format for BrokerCredential.accessToken. Owned by the package that
// owns the schema, so this process and services/api cannot drift into
// incompatible envelopes. Static, not dynamic like the Prisma import below: it
// is a pure crypto module with no database dependency, so importing it costs
// nothing on a machine that runs this bridge without Postgres.
import { decryptCredential } from '@startova/database';
import { DhanFootprintHost, footprintRecorderOn } from './footprint/dhan-host';
import { answerFootprint, isFootprintRoute } from './footprint/routes';

/**
 * Standalone live-quote server — deliberately outside services/api and
 * services/market-data's NestJS/Prisma apps.
 *
 * Purpose: prove and demo that DHAN_ACCESS_TOKEN/DHAN_CLIENT_ID deliver real
 * ticks end-to-end into the browser, without waiting on Postgres (unavailable
 * on this machine) or the auth-gated `/market-data/*` routes on services/api.
 * Not a replacement for the Phase 4 pipeline in
 * docs/product-architecture/DHAN-MARKET-DATA-INTEGRATION.md (no persistence,
 * no reconciliation, no Candle/Quote writes) — a read-only bridge from the
 * already-working DhanMarketFeed client to the dashboard.
 */

const PORT = Number(process.env.DHAN_LIVE_PORT || 4600);

/**
 * Browser origins allowed to read this server cross-origin.
 *
 * Sourced from FRONTEND_URL (comma-separated, same convention as services/api's
 * CORS config) so there is one place that lists the app's origins. Any
 * localhost/127.0.0.1 port is additionally accepted OUTSIDE production, because
 * the web dev server takes whatever port is free and a fixed list would break
 * on every restart.
 *
 * An origin that is not listed simply gets no CORS header — the request still
 * succeeds for non-browser callers, which is the correct behaviour for a
 * read-only public data server: CORS is a browser-side read restriction, not an
 * access control, and pretending otherwise would be security theatre. The real
 * boundary for this process is that it is bound to localhost and reachable
 * publicly only through the web origin's explicit `/feed` route allowlist
 * (apps/web/feed-proxy-routes.mjs).
 */
const ALLOWED_ORIGINS = (process.env.FRONTEND_URL || 'http://localhost:3000')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function isAllowedFeedOrigin(origin: string): boolean {
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (process.env.NODE_ENV === 'production') return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || origin.endsWith('.trycloudflare.com');
}

/**
 * Where the Dhan access token comes from.
 *
 * Preferred source is the `BrokerCredential` row written by the API's
 * app-key consent flow (services/api/src/broker/dhan-auth.service.ts), so a
 * daily renewal is a click in the UI rather than an edit to
 * services/market-data/.env plus a restart of this process.
 *
 * `DHAN_ACCESS_TOKEN` remains the fallback, for two reasons: this bridge is
 * documented above as running without Postgres, and a machine that has never
 * run the consent flow must keep working exactly as before. The Prisma import
 * is therefore dynamic — no database, no crash, just the env value.
 *
 * Note this changes only WHERE the token is read, not how long it lasts. Dhan
 * caps every access token at 24 hours (SEBI rule on API access management), so
 * the app key removes the file edit, not the daily renewal.
 *
 * ── 2026-08-17: WHY THIS IS NO LONGER A MODULE-LEVEL `let` ────────────────
 *
 * It used to be `let DHAN_TOKEN`, assigned once by a `resolveDhanToken()` call
 * at the top of `main()`. Because Dhan's 24h cap is a regulatory ceiling, a
 * process that reads the token once and runs longer than a day is GUARANTEED to
 * end up holding a dead credential — and there was no path from "Dhan is
 * refusing me" back to "read the token again".
 *
 * That is exactly what happened: 18.4h uptime, a token renewed in `.env` 20
 * minutes earlier, api and sentinel both restarted and working, and this bridge
 * still presenting yesterday's token — answering every Sentinel observation
 * with an empty candle array that Sentinel reported to the user as "no real
 * market data available for NIFTY".
 *
 * `DhanCredential` makes the token re-resolvable: rejected once, re-read from
 * source on the next use. See its header for the concurrency conditions.
 */
const ENV_PATH = resolve(__dirname, '../../../.env');

/**
 * Short, non-reversible id of a token: lets `/health` and `npm run dhan:login`
 * confirm WHICH token the bridge holds without the token ever being printed.
 */
function tokenFingerprint(token: string): string {
  return createHash('sha256').update(token).digest('hex').slice(0, 12);
}

const dhanCredential = new DhanCredential({
  resolve: resolveDhanCredential,
  log: (message) => console.log(message),
  fingerprint: tokenFingerprint,
});

/** The operator command printed wherever a renewal is the fix. */
const RENEW_HINT = 'run `npm run dhan:login` to renew it';

/**
 * Non-null when the held token's own expiry (JWT `exp`) has passed.
 *
 * Dhan would refuse it anyway, but only after we spend a request and a
 * rate-limit slot learning that - and until something asks, every status
 * surface would keep calling a dead token "healthy". Failing fast here is what
 * "never silently continue with an expired credential" means in this process.
 */
function lapsedCredentialFault(): string | null {
  if (!dhanCredential.lapsed) return null;
  const at = dhanCredential.state().tokenExpiresAt;
  return `Dhan access token expired at ${at ?? 'an unknown time'} - ${RENEW_HINT}`;
}

/**
 * Read the current best credential: the operator-designated DB row if there is
 * one, otherwise `DHAN_ACCESS_TOKEN`.
 *
 * Called on first use AND after every rejection, so it must genuinely re-read
 * both sources. Note `readEnvFile` rather than `process.env`: this process's
 * `process.env` is a snapshot taken at boot, and dotenv would not have
 * overwritten an already-set variable anyway — so the renewed token an operator
 * just wrote to `.env` is only visible by reading the file. That distinction is
 * the whole difference between recovering automatically and needing a restart.
 */
async function resolveDhanCredential(): Promise<ResolvedCredential | null> {
  try {
    const { PrismaClient } = (await import('@prisma/client')) as typeof import('@prisma/client');
    const prisma = new PrismaClient();
    try {
      // SECURITY: reads only the credential explicitly designated
      // `isFeedDefault`, never "the row for this provider".
      //
      // BrokerCredential used to be a single global row, so `provider: 'dhan'`
      // identified it unambiguously. Credentials are now per-user
      // ((provider, userId), see 20260729020000_broker_credential_ownership), so
      // that query would resolve to "whichever user's row came back first" —
      // meaning any user who linked their own broker account could end up
      // powering the shared public feed as a side effect. The designation is an
      // operator action (POST /broker/dhan/admin/feed-default/:userId, gated by
      // ADMIN_API_TOKEN) and is unique per provider by a partial index.
      //
      // No designation set is a normal, expected state: it falls through to
      // DHAN_ACCESS_TOKEN below, exactly as an empty table always did.
      const row = await prisma.brokerCredential.findFirst({
        where: { provider: 'dhan', isFeedDefault: true },
      });
      // An expired stored token is worse than the env one: it is guaranteed to
      // fail on first use, so skip it rather than prefer it for being newer.
      if (row?.accessToken && (!row.expiresAt || row.expiresAt.getTime() > Date.now())) {
        // THE DECRYPTION BOUNDARY for this process.
        //
        // The column is AES-256-GCM ciphertext as of 2026-08-20 — it used to be
        // plaintext, so a stolen database or backup was a working brokerage
        // credential for every linked user. `decryptCredential` is the ONLY
        // place in this file that turns it back into a token, and it happens
        // here rather than at startup so the plaintext lives for as short a span
        // as the design allows.
        //
        // The ciphertext is bound to (provider, userId) as associated data, so
        // this open fails if the row was assembled from someone else's
        // ciphertext — which is the point of passing `row.userId` rather than a
        // constant.
        const opened = decryptCredential(row.accessToken, {
          provider: 'dhan',
          userId: row.userId,
        });

        if (opened.kind === 'decrypted') {
          return {
            accessToken: opened.accessToken,
            source: 'db',
            expiresAt: row.expiresAt,
            tokenExpiresAt: decodeDhanTokenExpiry(opened.accessToken) ?? row.expiresAt,
            detail: `db:${row.source ?? 'unknown'}`,
          };
        }

        if (opened.kind === 'legacy-plaintext') {
          // A row written before encryption shipped. Honoured, so deploying the
          // encrypting build never takes the feed down — and warned loudly,
          // because a half-migrated database that stays quiet is one nobody
          // finishes migrating.
          console.warn(
            '[dhan] SECURITY: the feed credential is stored UNENCRYPTED at rest. ' +
            'Run `npm run credential:migrate -w @startova/database` to seal it.',
          );
          return {
            accessToken: opened.accessToken,
            source: 'db',
            expiresAt: row.expiresAt,
            tokenExpiresAt: decodeDhanTokenExpiry(opened.accessToken) ?? row.expiresAt,
            detail: `db:${row.source ?? 'unknown'}:plaintext`,
          };
        }

        // Wrong key, rotated-out key, or a tampered row. Never hand a garbage
        // value to Dhan — fall through to DHAN_ACCESS_TOKEN, which is the same
        // path an expired token takes. `code` is a stable enum, never material.
        console.warn(
          `[dhan] stored credential could not be decrypted (${opened.code}) — falling back to DHAN_ACCESS_TOKEN`,
        );
      } else if (row) {
        console.warn('[dhan] stored token has expired — falling back to DHAN_ACCESS_TOKEN');
      }
    } finally {
      await prisma.$disconnect();
    }
  } catch (err) {
    console.warn(`[dhan] BrokerCredential unavailable (${err instanceof Error ? err.message : String(err)}) — using DHAN_ACCESS_TOKEN`);
  }
  // The FILE, not process.env — see the docstring above. `process.env` is kept
  // as a second fallback for deployments that set the variable directly and
  // ship no `.env` at all (containers, systemd).
  const fromFile = readEnvFile(ENV_PATH, readFileSync)['DHAN_ACCESS_TOKEN'];
  const accessToken = fromFile || process.env.DHAN_ACCESS_TOKEN || '';
  if (!accessToken) return null;
  return {
    accessToken,
    source: 'env',
    // Dhan states no expiry on a raw token, and inventing one would make a
    // working credential look dead. The 24h cap is enforced by Dhan refusing
    // it, which `invalidate()` now handles.
    expiresAt: null,
    // ...but the token states its own expiry in its JWT `exp`. Recorded as
    // ADVISORY (alerts, fail-fast once lapsed), never as `expiresAt`, which
    // would make every read past that moment re-resolve from disk.
    tokenExpiresAt: decodeDhanTokenExpiry(accessToken),
    detail: fromFile ? `env:${ENV_PATH}` : 'env:process',
  };
}

type InstrumentMeta = { symbol: string; displayName: string; securityId: string; exchangeSegment: 'IDX_I' | 'NSE_EQ' | 'BSE_EQ' | 'MCX_COMM' };

// Security ids confirmed against Dhan's own published scrip master
// (api-scrip-master.csv, IDX_I rows; MIDCPNIFTY re-confirmed 2026-12-10).
// Indices are a small, stable set (no roll-forward, no renames) so this stays
// hardcoded — everything else below is resolved live from the scrip master at
// boot. Hardcoded rather than resolved deliberately: the headline strip is the
// one group that must still appear if the master fetch degrades.
const INDEX_INSTRUMENTS: InstrumentMeta[] = [
  { symbol: 'NIFTY', displayName: 'Nifty 50', securityId: '13', exchangeSegment: 'IDX_I' },
  { symbol: 'BANKNIFTY', displayName: 'Nifty Bank', securityId: '25', exchangeSegment: 'IDX_I' },
  { symbol: 'FINNIFTY', displayName: 'Fin Nifty', securityId: '27', exchangeSegment: 'IDX_I' },
  // Nifty Midcap Select. Already a first-class symbol everywhere ELSE in the
  // product — DASHBOARD_INDEX_SYMBOLS, DEFAULT_ALLOWED_SYMBOLS for paper
  // execution, the option-chain lot-size and strike-step tables, the search
  // catalog — and it was the one of those five the feed did not carry, so
  // `MarketPriceService.getPrice` answered a MIDCPNIFTY spot order with
  // "No live quote for MIDCPNIFTY right now" while the ticker showed it a
  // hardcoded 13,120.50. Its OPTIONS were never affected: those price from
  // /optionchain, which resolves any underlying from the full scrip master.
  { symbol: 'MIDCPNIFTY', displayName: 'Nifty Midcap Select', securityId: '442', exchangeSegment: 'IDX_I' },
  { symbol: 'SENSEX', displayName: 'BSE Sensex', securityId: '51', exchangeSegment: 'IDX_I' },
  { symbol: 'BANKEX', displayName: 'BSE BANKEX', securityId: '69', exchangeSegment: 'IDX_I' },
  { symbol: 'INDIAVIX', displayName: 'India VIX', securityId: '21', exchangeSegment: 'IDX_I' },
];

/**
 * The NSE sectoral indices, streamed as their own group.
 *
 * ── WHY A SEPARATE GROUP AND NOT MORE `INDEX_INSTRUMENTS` ──────────────────
 *
 * `indices` is consumed as "the headline index strip" by a dozen surfaces —
 * the scrolling Ticker, IndexOverview, DashboardHero, MarketsWorkspace,
 * ChartPanel — and, in services/api, by `market-price.service`, which prices
 * ORDERS from it. Appending nine sector indices there would silently push
 * NIFTY METAL into the ticker and into the order-pricing map, which is a
 * change nobody asked for in either place. A new group is additive: a surface
 * sees sector rows only by asking for them.
 *
 * `BANKNIFTY` is deliberately ABSENT from this list even though Banking is one
 * of the nine tiles. It is already tracked as a headline index, and a second
 * entry would mean a second websocket subscription and a second copy of the
 * same quote under a different key. `snapshot()` lends the existing index quote
 * to the sectors group instead — one subscription, shown in two places.
 *
 * Dhan's own IDX_I trading symbols (verified against api-scrip-master.csv,
 * 2026-12-09); security ids are resolved live from the master at boot rather
 * than hardcoded, so a re-numbered index does not need a code change.
 *
 * These carry Dhan's REAL display name on the wire ("Nifty IT", "NIFTY PSU
 * Bank"), not a shortened tile caption. The /news grid is three across and
 * wants "IT"; the scrolling ticker sits them beside "Nifty 50" and wants
 * "Nifty IT". Shortening here would have served the first surface and made the
 * second read as a bare "IT" with no indication of what it is — so the short
 * form is derived by whichever client needs it, and the feed states the
 * instrument's actual name.
 */
const SECTOR_INDEX_SYMBOLS: string[] = [
  'NIFTYIT',
  'NIFTY FMCG',
  'NIFTY PHARMA',
  'NIFTY AUTO',
  'NIFTY METAL',
  'NIFTY REALTY',
  'NIFTY MEDIA',
  'NIFTY PSU BANK',
];

/** The headline index that doubles as the Banking sector tile. */
const BANKING_SECTOR_INDEX = 'BANKNIFTY';

/**
 * The NSE F&O-eligible stock universe — same list (and source: NSE's
 * `NSE_FO_SosScheme.csv` strike-scheme export) as
 * `apps/web/src/lib/mock/foUniverse.ts`. Duplicated rather than imported:
 * this service is deliberately isolated from apps/* (see the module
 * docstring on `FO_STOCK_UNIVERSE` — "Never reached by apps/*" holds in the
 * other direction too, this workspace has no path into apps/web). Symbols
 * only — display names and security ids are resolved live below, so a stock
 * renamed on the exchange (as Tata Motors and Zomato both were, see the
 * aliases below) only needs updating in one direction, not kept in sync.
 *
 * It is the floor, not the whole: at boot `resolveUniverse` adds every stock the
 * exchange lists a future on now (`stocksWithFutures`), so a stock NSE adds
 * to F&O appears by itself. One that leaves F&O stays, for the people who follow it.
 */
const FO_STOCK_SYMBOLS = [
  '360ONE', 'ABB', 'ABCAPITAL', 'ADANIENSOL', 'ADANIENT', 'ADANIGREEN', 'ADANIPORTS', 'ADANIPOWER', 'ALKEM', 'AMBER',
  'AMBUJACEM', 'ANGELONE', 'APLAPOLLO', 'APOLLOHOSP', 'ASHOKLEY', 'ASIANPAINT', 'ASTRAL', 'AUBANK', 'AUROPHARMA', 'AXISBANK',
  'BAJAJ-AUTO', 'BAJAJFINSV', 'BAJAJHLDNG', 'BAJFINANCE', 'BANDHANBNK', 'BANKBARODA', 'BANKINDIA', 'BDL', 'BEL', 'BHARATFORG',
  'BHARTIARTL', 'BHEL', 'BIOCON', 'BLUESTARCO', 'BOSCHLTD', 'BPCL', 'BRITANNIA', 'BSE', 'CAMS', 'CANBK',
  'CDSL', 'CGPOWER', 'CHOLAFIN', 'CIPLA', 'COALINDIA', 'COCHINSHIP', 'COFORGE', 'COLPAL', 'CONCOR', 'CROMPTON',
  'CUMMINSIND', 'DABUR', 'DALBHARAT', 'DELHIVERY', 'DIVISLAB', 'DIXON', 'DLF', 'DMART', 'DRREDDY', 'EICHERMOT',
  'ETERNAL', 'EXIDEIND', 'FEDERALBNK', 'FORCEMOT', 'FORTIS', 'GAIL', 'GLENMARK', 'GMRAIRPORT', 'GODFRYPHLP', 'GODREJCP',
  'GODREJPROP', 'GRASIM', 'GVT&D', 'HAL', 'HAVELLS', 'HCLTECH', 'HDFCAMC', 'HDFCBANK', 'HDFCLIFE', 'HEROMOTOCO',
  'HINDALCO', 'HINDPETRO', 'HINDUNILVR', 'HINDZINC', 'HYUNDAI', 'ICICIBANK', 'ICICIGI', 'IDEA', 'IDFCFIRSTB',
  'IEX', 'INDHOTEL', 'INDIANB', 'INDIGO', 'INDUSINDBK', 'INDUSTOWER', 'INFY', 'INOXWIND', 'IOC', 'IREDA',
  'IRFC', 'ITC', 'JINDALSTEL', 'JIOFIN', 'JSWENERGY', 'JSWSTEEL', 'JUBLFOOD', 'KALYANKJIL', 'KAYNES', 'KEI',
  'KFINTECH', 'KOTAKBANK', 'KPITTECH', 'LAURUSLABS', 'LICHSGFIN', 'LICI', 'LODHA', 'LT', 'LTF', 'LTM',
  'LUPIN', 'M&M', 'MANAPPURAM', 'MANKIND', 'MARICO', 'MARUTI', 'MAXHEALTH', 'MAZDOCK', 'MCX', 'MFSL',
  'MOTHERSON', 'MOTILALOFS', 'MPHASIS', 'MUTHOOTFIN', 'NAM-INDIA', 'NATIONALUM', 'NAUKRI', 'NBCC', 'NESTLEIND', 'NHPC',
  'NMDC', 'NTPC', 'NUVAMA', 'NYKAA', 'OBEROIRLTY', 'OFSS', 'OIL', 'ONGC', 'PAGEIND', 'PATANJALI',
  'PAYTM', 'PERSISTENT', 'PETRONET', 'PFC', 'PGEL', 'PHOENIXLTD', 'PIDILITIND', 'PIIND', 'PNB', 'PNBHOUSING',
  'POLICYBZR', 'POLYCAB', 'POWERGRID', 'POWERINDIA', 'PREMIERENE', 'PRESTIGE', 'RADICO', 'RBLBANK', 'RECLTD', 'RELIANCE',
  'RVNL', 'SAIL', 'SBICARD', 'SBILIFE', 'SBIN', 'SHREECEM', 'SHRIRAMFIN', 'SIEMENS', 'SOLARINDS', 'SONACOMS',
  'SRF', 'SUNPHARMA', 'SUPREMEIND', 'SUZLON', 'SWIGGY', 'TATACONSUM', 'TATAELXSI', 'TATAPOWER', 'TATASTEEL', 'TCS',
  'TECHM', 'TIINDIA', 'TITAN', 'TMPV', 'TORNTPHARM', 'TRENT', 'TVSMOTOR', 'ULTRACEMCO', 'UNIONBANK', 'UNITDSPR',
  'UNOMINDA', 'UPL', 'VBL', 'VEDL', 'VMM', 'VOLTAS', 'WAAREEENER', 'WIPRO', 'YESBANK', 'ZYDUSLIFE',
];

/**
 * Legacy dashboard symbol -> real current Dhan trading symbol. Two of the
 * F&O universe's real names are corporate-action renames the older dashboard
 * mock data (lib/mock/market.ts WATCHLIST/TOP_GAINERS/SECTOR_STOCKS) still
 * addresses under the pre-rename symbol: Tata Motors demerged into Tata
 * Motors Passenger Vehicles (TMPV, already in FO_STOCK_SYMBOLS) and Tata
 * Motors Limited — commercial vehicles (TMCV, not F&O-eligible under that
 * name so not in the list above); Zomato renamed to Eternal (ETERNAL,
 * already in FO_STOCK_SYMBOLS). Resolving both keeps the dashboard's older
 * symbol keys live without renaming them everywhere they're used.
 */
const LEGACY_STOCK_ALIASES: Array<{ symbol: string; displayName: string; dhanTradingSymbol: string }> = [
  { symbol: 'TATAMOTORS', displayName: 'Tata Motors', dhanTradingSymbol: 'TMCV' },
  { symbol: 'ZOMATO', displayName: 'Eternal (Zomato)', dhanTradingSymbol: 'ETERNAL' },
  { symbol: 'ICICIPRULI', displayName: 'ICICI Life Insurance', dhanTradingSymbol: 'ICICILIFE' },
];

/** MCX front-month contracts to track, one per underlying. Resolved to a
 *  concrete security id at boot (see `resolveCommodityInstruments`) — no
 *  more hand-maintained, silently-expiring security ids. */
const COMMODITY_UNDERLYINGS: Array<{ symbol: string; displayName: string }> = [
  { symbol: 'GOLD', displayName: 'Gold' },
  // GOLDTEN is here for one reason: GOLD's trading unit is 1 kg, quoted per
  // 10 g, so a single lot is ~100x the quoted price — on the order of a crore
  // of notional. No paper wallet in this system can hold one, and the sizer
  // correctly returns zero lots, which is indistinguishable from "found no
  // setup". GOLDTEN is the same metal at 10 g, so its lot is a hundredth of
  // GOLD's and roughly a tenth of GOLDM's.
  //
  // Safe to add before anyone can confirm Dhan's exact `symbolName`: an
  // unresolved underlying logs `no unexpired FUTCOM contract found` and is
  // skipped, and the `resolved N/M commodities` line below counts it. Nothing
  // fabricates an id, and nothing downstream sees a symbol with no feed —
  // which is why the spec entry stays `tradeable: false` until that log is
  // read.
  { symbol: 'GOLDTEN', displayName: 'Gold Ten' },
  { symbol: 'SILVER', displayName: 'Silver' },
  { symbol: 'CRUDEOIL', displayName: 'Crude Oil' },
  { symbol: 'NATURALGAS', displayName: 'Natural Gas' },
  { symbol: 'COPPER', displayName: 'Copper' },
];

// ---------------------------------------------------------------------------
// Scrip master — resolves real Dhan security ids for stocks/ETFs/commodities
// at boot, replacing hand-typed ids that silently go stale (renames,
// monthly futures rollovers). Pure download + parse, no DB (see
// packages/market-data/src/providers/dhan/dhan-scrip-master.ts) — the same
// parser services/market-data's `scrip:sync` CLI uses against Postgres, used
// here read-only and in-memory instead.
// ---------------------------------------------------------------------------

const SCRIP_MASTER_URL = process.env.DHAN_SCRIP_MASTER_URL || 'https://images.dhan.co/api-data/api-scrip-master.csv';
const CASH_SERIES = ['EQ', 'BE'];

interface ResolvedUniverse {
  stocks: InstrumentMeta[];
  etfs: InstrumentMeta[];
  commodities: InstrumentMeta[];
  /** The NSE sectoral indices (see SECTOR_INDEX_SYMBOLS), resolved from the
   *  master, carrying Dhan's own display name. */
  sectors: InstrumentMeta[];
  /** Every NSE index / equity row from the master, keyed by trading symbol —
   *  the full market, not the curated live-feed subset below. Used to
   *  resolve option-chain underlyings for ANY symbol dynamically (see
   *  `resolveOptionUnderlying` in main()), not just the ones this bridge
   *  happens to stream live ticks for. */
  indexBySymbol: Map<string, ScripMasterRow>;
  equityBySymbol: Map<string, ScripMasterRow>;
  /** ETF and resolved front-month commodity rows, keyed the same way — full
   *  scrip-master rows (lot size, tick size, ISIN included), for the
   *  `/instrument` metadata endpoint. */
  etfBySymbol: Map<string, ScripMasterRow>;
  commodityRowBySymbol: Map<string, ScripMasterRow>;
  /** Underlying symbol -> the exchange-defined lot size for its DERIVATIVE
   *  contracts (NIFTY 65, SENSEX 20, ADANIPOWER 3550, ...). Distinct from a
   *  cash-equity row's own `lotSize`, which is always 1 — an option on
   *  RELIANCE trades in multiples of 500 even though RELIANCE shares trade
   *  in 1s. Derived from the OPTIDX/OPTSTK/FUTIDX/FUTSTK rows (~125k of
   *  them) but only the ~239 distinct underlyings are retained. */
  derivativeLotSizeByUnderlying: Map<string, number>;
}

/**
 * The last good copy of the master, used when Dhan's file host is down at
 * boot. Git-ignored with the rest of `services/market-data/.cache/`.
 */
const SCRIP_MASTER_CACHE_FILE =
  process.env.DHAN_SCRIP_MASTER_CACHE_FILE || resolve(__dirname, '../.cache/scrip-master.csv');
const SCRIP_MASTER_TIMEOUT_MS = (() => {
  const raw = Number(process.env.DHAN_SCRIP_MASTER_TIMEOUT_MS);
  return Number.isFinite(raw) && raw >= 5_000 ? raw : 90_000;
})();

/** Where this run's universe came from, for /health. */
let scripMasterInfo: { source: 'download' | 'cache'; loadedAt: string; cacheAgeHours: number | null; downloadError: string | null } | null =
  null;

/** Shares of both exchanges, read only while the footprint recorder is on. */
let footprintRows: ScripMasterRow[] = [];

async function loadScripMaster(): Promise<ScripMasterRow[]> {
  console.log('[scrip-master] downloading Dhan instrument master…');
  // Bounded, retried, and backed by the last good copy: a slow or down file
  // host used to stop the bridge from starting at all (see scrip-master-source.ts).
  const loaded = await loadScripMasterCsv({
    download: async () => {
      const res = await fetch(SCRIP_MASTER_URL, { signal: AbortSignal.timeout(SCRIP_MASTER_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    },
    readCache: async () => {
      // One descriptor for both the age and the bytes, so they describe the
      // same file even if it is replaced in between.
      let fd: number | null = null;
      try {
        fd = openSync(SCRIP_MASTER_CACHE_FILE, 'r');
        const savedAt = fstatSync(fd).mtimeMs;
        return { csv: readFileSync(fd, 'utf8'), savedAt };
      } catch {
        return null;
      } finally {
        if (fd !== null) closeSync(fd);
      }
    },
    writeCache: async (text) => {
      mkdirSync(dirname(SCRIP_MASTER_CACHE_FILE), { recursive: true });
      const tmp = `${SCRIP_MASTER_CACHE_FILE}.tmp`;
      writeFileSync(tmp, text);
      renameSync(tmp, SCRIP_MASTER_CACHE_FILE);
    },
    log: (line) => console.warn(line),
  });
  scripMasterInfo = {
    source: loaded.source,
    loadedAt: new Date().toISOString(),
    cacheAgeHours: loaded.cacheAgeMs === null ? null : Math.round(loaded.cacheAgeMs / 360_000) / 10,
    downloadError: loaded.downloadError,
  };
  const csv = loaded.csv;
  if (footprintRecorderOn()) footprintRows = parseScripMaster(csv, { segments: ['NSE_EQ', 'BSE_EQ', 'NSE_FNO', 'BSE_FNO'] }).rows;
  // NSE_FNO/BSE_FNO are parsed purely to harvest per-underlying derivative
  // lot sizes (see derivativeLotSizeByUnderlying) — no contract rows are
  // retained past `resolveUniverse`, and nothing here is subscribed to the
  // live feed. Order quantity validation is wrong without them.
  const { rows, skipped, outOfScope } = parseScripMaster(csv, {
    segments: ['IDX_I', 'NSE_EQ', 'MCX_COMM', 'NSE_FNO', 'BSE_FNO'],
    series: CASH_SERIES,
  });
  console.log(`[scrip-master] parsed ${rows.length} row(s) in scope (${outOfScope} out of scope, ${skipped.length} skipped)`);
  return rows;
}

const DERIVATIVE_INSTRUMENTS = new Set(['OPTIDX', 'OPTSTK', 'FUTIDX', 'FUTSTK']);

/**
 * Extracts the underlying from a derivative trading symbol by cutting at the
 * expiry token: "BANKNIFTY-Sep2026-72600-CE" -> BANKNIFTY,
 * "BAJAJ-AUTO-Sep2026-14800-CE" -> BAJAJ-AUTO, "GOLD-05Aug2026-FUT" -> GOLD.
 *
 * Splitting on the first "-" is WRONG and was a real bug here: underlyings
 * that contain a hyphen (BAJAJ-AUTO, NAM-INDIA, M&M-…) silently truncated to
 * "BAJAJ"/"NAM", so their option lot size resolved to null and an order
 * ticket would have validated quantity against the wrong (or no) lot.
 */
function underlyingFromContractSymbol(tradingSymbol: string): string | null {
  const match = /^(.+?)-\d{0,2}[A-Za-z]{3}\d{4}-/.exec(tradingSymbol);
  return match ? match[1].toUpperCase() : null;
}

function resolveUniverse(rows: ScripMasterRow[]): ResolvedUniverse {
  const indexBySymbol = new Map<string, ScripMasterRow>();
  const equityBySymbol = new Map<string, ScripMasterRow>();
  const etfRows: ScripMasterRow[] = [];
  const commodityFutRows: ScripMasterRow[] = [];
  const derivativeLotSizeByUnderlying = new Map<string, number>();
  const wanted = Array.from(new Set([...FO_STOCK_SYMBOLS, ...stocksWithFutures(rows, underlyingFromContractSymbol, Date.now())]));
  const named = new Set([...wanted, ...LEGACY_STOCK_ALIASES.map((a) => a.dhanTradingSymbol)]);

  for (const row of rows) {
    if (row.instrument && DERIVATIVE_INSTRUMENTS.has(row.instrument)) {
      // Every contract on one underlying shares its lot size, so first wins.
      const underlying = underlyingFromContractSymbol(row.tradingSymbol);
      if (underlying && row.lotSize && !derivativeLotSizeByUnderlying.has(underlying)) {
        derivativeLotSizeByUnderlying.set(underlying, row.lotSize);
      }
      continue;
    }
    if (row.exchangeSegment === 'IDX_I') {
      indexBySymbol.set(row.tradingSymbol.toUpperCase(), row);
    } else if (row.exchangeSegment === 'NSE_EQ' && isShareRow(row, named)) {
      equityBySymbol.set(row.tradingSymbol.toUpperCase(), row);
    } else if (row.exchangeSegment === 'NSE_EQ' && row.instrumentType === 'ETF') {
      etfRows.push(row);
    } else if (row.exchangeSegment === 'MCX_COMM' && row.instrument === 'FUTCOM') {
      commodityFutRows.push(row);
    }
  }

  const stocks: InstrumentMeta[] = [];
  const notFound: string[] = [];
  for (const symbol of wanted) {
    const row = equityBySymbol.get(symbol.toUpperCase());
    if (!row) {
      notFound.push(symbol);
      continue;
    }
    stocks.push({ symbol, displayName: row.displayName || row.symbolName, securityId: row.securityId, exchangeSegment: 'NSE_EQ' });
  }
  for (const alias of LEGACY_STOCK_ALIASES) {
    const row = equityBySymbol.get(alias.dhanTradingSymbol.toUpperCase());
    if (!row) {
      notFound.push(`${alias.symbol} (as ${alias.dhanTradingSymbol})`);
      continue;
    }
    stocks.push({ symbol: alias.symbol, displayName: alias.displayName, securityId: row.securityId, exchangeSegment: 'NSE_EQ' });
  }
  if (notFound.length > 0) {
    console.warn(`[scrip-master] ${notFound.length} stock symbol(s) not found in the master (skipped): ${notFound.join(', ')}`);
  }

  const etfBySymbol = new Map<string, ScripMasterRow>();
  for (const row of etfRows) etfBySymbol.set(row.tradingSymbol.toUpperCase(), row);
  const etfs: InstrumentMeta[] = etfRows
    .map((row) => ({
      symbol: row.tradingSymbol.toUpperCase(),
      displayName: row.displayName || row.symbolName,
      securityId: row.securityId,
      exchangeSegment: 'NSE_EQ' as const,
    }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));

  const now = Date.now();
  const commodities: InstrumentMeta[] = [];
  const commodityRowBySymbol = new Map<string, ScripMasterRow>();
  for (const underlying of COMMODITY_UNDERLYINGS) {
    const candidates = commodityFutRows
      .filter((row) => row.symbolName === underlying.symbol && row.expiryDate && row.expiryDate.getTime() >= now)
      .sort((a, b) => a.expiryDate!.getTime() - b.expiryDate!.getTime());
    const front = candidates[0];
    if (!front) {
      console.warn(`[scrip-master] no unexpired FUTCOM contract found for ${underlying.symbol}`);
      continue;
    }
    const monthLabel = front.expiryDate!.toLocaleString('en-US', { month: 'short' });
    commodities.push({
      symbol: underlying.symbol,
      displayName: `${underlying.displayName} (${monthLabel} fut)`,
      securityId: front.securityId,
      exchangeSegment: 'MCX_COMM',
    });
    commodityRowBySymbol.set(underlying.symbol, front);
  }

  // Sectoral indices, resolved by trading symbol like everything else rather
  // than carrying hardcoded security ids. One that the master does not list is
  // SKIPPED with a warning: a missing tile is honest, a guessed security id
  // would stream some other index's ticks under a sector's name.
  const sectors: InstrumentMeta[] = [];
  const sectorsNotFound: string[] = [];
  for (const tradingSymbol of SECTOR_INDEX_SYMBOLS) {
    const row = indexBySymbol.get(tradingSymbol.toUpperCase());
    if (!row) {
      sectorsNotFound.push(tradingSymbol);
      continue;
    }
    sectors.push({
      symbol: tradingSymbol.toUpperCase(),
      displayName: row.displayName || row.symbolName,
      securityId: row.securityId,
      exchangeSegment: 'IDX_I',
    });
  }
  if (sectorsNotFound.length > 0) {
    console.warn(`[scrip-master] ${sectorsNotFound.length} sector index/indices not found in the master (skipped): ${sectorsNotFound.join(', ')}`);
  }

  console.log(`[scrip-master] resolved ${stocks.length}/${wanted.length + LEGACY_STOCK_ALIASES.length} stocks, ${etfs.length} ETFs, ${commodities.length}/${COMMODITY_UNDERLYINGS.length} commodities, ${sectors.length}/${SECTOR_INDEX_SYMBOLS.length} sector indices, ${indexBySymbol.size} indices and ${equityBySymbol.size} equities available for option-chain lookup, ${derivativeLotSizeByUnderlying.size} derivative lot sizes`);
  return { stocks, etfs, commodities, sectors, indexBySymbol, equityBySymbol, etfBySymbol, commodityRowBySymbol, derivativeLotSizeByUnderlying };
}

interface LiveQuote {
  instrumentId: string;
  symbol: string;
  displayName: string;
  /**
   * The last VALID price, of any age — never a placeholder zero.
   *
   * `null` means one thing only: no valid price has ever been observed for
   * this instrument (a cold start with no recovery file and an upstream that
   * has not answered yet). Clients render that as "—". They must never
   * coalesce it to 0: that is the exact defect this contract exists to
   * prevent, where a closed market reported "NIFTY 50 — 0.00" as though the
   * index had fallen to nothing.
   */
  ltp: number | null;
  /** The previous session's close, as the exchange reported it. */
  previousClose: number | null;
  /** Null — not 0 — when it cannot be computed. An unmoved market and an
   *  unknown move are different facts and must look different. */
  change: number | null;
  changePct: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  bid: number | null;
  ask: number | null;
  volume: number | null;
  /** Provenance of `ltp` — 'live' during the session, 'previous-close' or
   *  'last-session-bar' once it is a carried-forward last valid price. Lets a
   *  surface label a frozen price honestly instead of implying a live tick. */
  priceSource: PriceSource | null;
  /** IST trading day (YYYY-MM-DD) `ltp` was observed in. */
  session: string | null;
  marketStatus: 'open' | 'closed';
  updatedAt: string | null;
  source: 'dhan';
}

/**
 * THE source of truth for what every tracked instrument is worth.
 *
 * Replaces the `Map<string, LiveQuote>` this used to be. That map was
 * overwritten wholesale on every tick, so an out-of-session packet — which
 * Dhan fills with zeros because there is nothing live to report — erased the
 * previous close that had arrived moments earlier on the subscribe-time
 * PREV_CLOSE packet. Every write now goes through `LastPriceStore`, which
 * cannot regress a valid price, and its contents survive a restart via
 * `persistLastPrices` below.
 */
const lastPrices = new LastPriceStore();
/** Display metadata per key, kept beside the prices so `snapshot()` can name an
 *  instrument that has no price yet without inventing one for it. */
const metaByKey = new Map<string, { meta: InstrumentMeta; kind: QuoteKind }>();
const sseClients = new Set<http.ServerResponse>();

type QuoteKind = 'index' | 'stock' | 'etf' | 'commodity' | 'sector' | 'cash';

/**
 * Where the last valid prices are kept between runs.
 *
 * Without this the bridge came up blank after every restart outside market
 * hours — a deploy at 16:00, a crash overnight, a laptop resuming — and stayed
 * blank until the next session opened, because a closed exchange sends nothing
 * to repopulate it from. The file holds only public last-traded prices: no
 * credentials, no user data.
 */
const LAST_PRICE_FILE =
  process.env.DHAN_LIVE_LAST_PRICE_FILE || resolve(__dirname, '../.cache/last-prices.json');

function restoreLastPrices(): void {
  try {
    const restored = lastPrices.hydrate(
      shareStoredPrices(JSON.parse(readFileSync(LAST_PRICE_FILE, 'utf8')), [...metaByKey].map(([key, { meta }]) => ({ ...meta, key })), (m) => m.key),
    );
    console.log(`[last-price] recovered ${restored} last valid prices from ${LAST_PRICE_FILE}`);
  } catch (err) {
    // Absent on a first run, and unreadable is not fatal — the feed refills it.
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ENOENT') console.warn(`[last-price] could not read ${LAST_PRICE_FILE}: ${String(err)}`);
  }
}

function persistLastPrices(): void {
  try {
    mkdirSync(dirname(LAST_PRICE_FILE), { recursive: true });
    // Write-then-rename: a process killed mid-write leaves the previous good
    // file intact rather than a truncated one that hydrates to nothing.
    const tmp = `${LAST_PRICE_FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(lastPrices.serialize()), 'utf8');
    renameSync(tmp, LAST_PRICE_FILE);
  } catch (err) {
    console.warn(`[last-price] could not persist to ${LAST_PRICE_FILE}: ${String(err)}`);
  }
}

/**
 * The last option chains Dhan sent, kept between runs beside the last prices.
 * Shown by the option chain page, with their time, while Dhan does not answer.
 * They never price anything: see `saved-chains.ts`.
 */
const CHAIN_FILE = process.env.DHAN_LIVE_CHAIN_FILE || resolve(dirname(LAST_PRICE_FILE), 'option-chains.json');
const savedChains = new SavedChains<OptionStrikeOut>();

function restoreSavedChains(): void {
  try {
    const restored = savedChains.restore(JSON.parse(readFileSync(CHAIN_FILE, 'utf8')), tradingDateIso(), Date.now());
    console.log(`[option-chain] recovered ${restored} saved chains from ${CHAIN_FILE}`);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ENOENT') console.warn(`[option-chain] could not read ${CHAIN_FILE}: ${String(err)}`);
  }
}

function persistSavedChains(): void {
  const chains = savedChains.takeChanges(tradingDateIso());
  if (!chains) return;
  try {
    mkdirSync(dirname(CHAIN_FILE), { recursive: true });
    const tmp = `${CHAIN_FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(chains), 'utf8');
    renameSync(tmp, CHAIN_FILE);
  } catch (err) {
    savedChains.markChanged();
    console.warn(`[option-chain] could not persist to ${CHAIN_FILE}: ${String(err)}`);
  }
}

/**
 * Live LTP for individual OPTION contracts, keyed by Dhan securityId.
 *
 * Dhan's option-chain REST endpoint is rate-limited to roughly one call every
 * 3s, so a chain built purely from it always lags the market — which is what
 * made per-strike prices visibly "stop" between refreshes. The websocket feed
 * has no such limit, so the strikes a user is actually looking at get
 * subscribed on demand (see `ensureOptionSubscription`) and their prices are
 * overlaid onto the chain response. OI / IV / Greeks still come from the REST
 * chain at its own cadence; only the price ticks in real time.
 *
 * Not subscribed at boot: there are ~125k listed contracts and a connection
 * holds 5,000 subscriptions, so slots are spent only where someone is looking.
 */
const optionLtpBySecurityId = new Map<string, number>();

/**
 * Is the NSE cash session trading right now.
 *
 * ── WHAT THIS USED TO BE, AND THE TWO BUGS IT CARRIED (fixed 2026-09-07) ───
 *
 * A local weekday-plus-time-window function, with its own docstring admitting
 * both of its defects:
 *
 *   1. "No holiday calendar available … a trading holiday will show OPEN here
 *      when the exchange is actually closed." That gap was closed for Sentinel
 *      on 2026-08-16 by reading `@startova/market-data`'s published list; this
 *      bridge was never converted, so the two runtimes disagreed about whether
 *      the market was open on Republic Day.
 *   2. "MCX runs a separate, longer session (until ~23:30 IST); this flag is
 *      reported only for the NSE-listed indices/stocks/ETFs, not the
 *      commodities." That sentence described an INTENT the code did not honour
 *      — `toLiveQuote` stamped this NSE flag onto every quote it built,
 *      commodities included. MCX GOLD therefore reported `closed` from 15:30
 *      while the exchange traded for another eight hours, and because
 *      `execution-fill.ts` refuses a fill on `!marketOpen`, a commodity agent
 *      silently lost two thirds of its session.
 *
 * Both are now one call into the shared venue-session module, which owns the
 * window, the calendar binding and the day boundary for every venue — the same
 * argument that moved the holiday list out of three runtimes and into one
 * package. See `packages/market-data/src/calendar/venue-session.ts`.
 */
function isMarketOpen(now = new Date()): boolean {
  return isVenueOpen('NSE', now);
}

/**
 * Is the venue THIS instrument trades on open right now.
 *
 * The per-instrument answer, and the one that belongs on a quote. `getPrice` in
 * services/api reads `quote.marketStatus === 'open'` straight through into the
 * paper-fill path, so this function is what decides whether a gold order can
 * fill at 18:00.
 */
function isInstrumentVenueOpen(meta: InstrumentMeta, now = new Date()): boolean {
  return isVenueOpen(venueForExchangeSegment(meta.exchangeSegment), now);
}

/**
 * Project one instrument's remembered state into the wire shape.
 *
 * Deliberately a READ. It used to be a constructor taking a single tick, which
 * is why one empty packet could define the whole quote: `previousClose ??
 * open ?? ltp ?? 0` resolved to 0 the moment the exchange stopped sending
 * values, and `?? 0` on bid/ask/volume dressed four more absences as
 * observations. There is nothing to coalesce here — the store either knows a
 * price or reports that it does not.
 */
function liveQuoteFor(key: string): LiveQuote | null {
  const entry = metaByKey.get(key);
  if (!entry) return null;
  const { meta } = entry;
  const quote = lastPrices.get(key);
  const view = toQuoteView(quote);
  return {
    instrumentId: meta.securityId,
    symbol: meta.symbol,
    displayName: meta.displayName,
    ltp: view.ltp,
    previousClose: view.previousClose,
    change: view.change,
    changePct: view.changePct,
    open: quote.open,
    high: quote.high,
    low: quote.low,
    close: quote.close,
    bid: quote.bid,
    ask: quote.ask,
    volume: quote.volume,
    priceSource: view.source,
    session: view.session,
    // THIS INSTRUMENT'S venue, not the NSE one. Was `isMarketOpen()` for every
    // quote, which put MCX commodities on an equity session — see the note on
    // `isMarketOpen` above.
    marketStatus: isInstrumentVenueOpen(meta) ? 'open' : 'closed',
    updatedAt: view.at,
    source: 'dhan',
  };
}

/** Fold one tick into the last-price store. The tick's own fields are already
 *  `undefined`-for-absent (the parser's `price()` rule), so this hands them
 *  straight to the merge without a defaulting step of its own. */
function observeTick(key: string, tick: MarketTick, source: PriceSource = 'live'): void {
  lastPrices.observe(
    key,
    {
      ltp: tick.ltp,
      previousClose: tick.previousClose,
      open: tick.open,
      high: tick.high,
      low: tick.low,
      close: tick.close,
      bid: tick.bid,
      ask: tick.ask,
      volume: tick.volume,
      at: tick.at,
    },
    { source },
  );
}

function snapshot() {
  const indices: LiveQuote[] = [];
  const stocks: LiveQuote[] = [];
  const etfs: LiveQuote[] = [];
  const commodities: LiveQuote[] = [];
  const sectors: LiveQuote[] = [];
  for (const [key, { kind }] of metaByKey) {
    if (kind === 'cash') continue; // on /quotes/cash only, see cash-wire.ts
    const quote = liveQuoteFor(key);
    if (!quote) continue;
    if (kind === 'index') indices.push(quote);
    else if (kind === 'stock') stocks.push(quote);
    else if (kind === 'etf') etfs.push(quote);
    else if (kind === 'sector') sectors.push(quote);
    else commodities.push(quote);
  }
  // Nifty Bank is a headline index AND the Banking sector index. It is
  // subscribed once, as an index, and lent to the sectors group here rather
  // than tracked twice — see SECTOR_INDEX_SYMBOLS. Like every other row here
  // it carries its real name, "Nifty Bank"; short tile captions are derived
  // client-side.
  const banking = liveQuoteFor(`index:${BANKING_SECTOR_INDEX}`);
  if (banking) sectors.push(banking);
  // The top-level flag stays NSE, deliberately. Its two consumers in
  // services/api are `getOptionPrice` (NSE/BSE index options, correct) and
  // `feedFreshness` (which asks "should ticks be advancing", and the index feed
  // is what that judges). Per-instrument callers must read the quote's own
  // `marketStatus`, which is now venue-correct — a single scalar cannot answer
  // "is the market open" once the snapshot spans two exchanges with different
  // sessions, and pretending it can is the bug fixed above.
  // `phase` tells the pre-open (09:00 to 09:15) apart from a closed exchange.
  return { marketOpen: isMarketOpen(), phase: indianMarketState(new Date()).state, indices, sectors, stocks, etfs, commodities };
}

/**
 * Live or delayed display (Task 9B, a licensing switch; default live).
 *
 * Read once at boot. A malformed MARKET_DATA_DISPLAY_DELAY_MIN throws here and
 * stops the bridge, because a typo must never fall back to live prices.
 */
const DISPLAY = loadDisplayPolicy();
const DISPLAY_DELAY_MS = DISPLAY.delayMinutes * 60_000;
/** One capture every 10 s: what is served is 0-10 s older than the delay. */
const DELAY_CAPTURE_MS = 10_000;
const delayedSnapshots = DISPLAY_DELAY_MS > 0 ? new DelayedSnapshotBuffer(DISPLAY_DELAY_MS) : null;

function captureDelayedSnapshot(): void {
  delayedSnapshots?.capture(Date.now(), JSON.stringify({ ...snapshot(), display: displayStamp(DISPLAY) }));
}

/**
 * Delayed mode only: may the CURRENT snapshot be served as it is?
 *
 * Only when nothing in it can be younger than the delay, judged two ways: the
 * bridge has received no tick within the delay (its own receive clock, which
 * also moves on packets that carry bid/ask/OHLC but no trade), and the newest
 * last-trade stamp is older than the delay (a recovery file loaded at boot has
 * no receive time at all).
 */
function currentIsOldEnough(current: Record<string, unknown>, now: number): boolean {
  const lastReceived = tickClock.lastAt();
  if (lastReceived !== null && now - lastReceived < DISPLAY_DELAY_MS) return false;
  const newest = newestQuoteMs(current);
  return newest === null || now - newest >= DISPLAY_DELAY_MS;
}

/** Delayed mode: true while no snapshot old enough exists to serve. */
function displayWarmingUp(now = Date.now()): boolean {
  if (!delayedSnapshots) return false;
  if (currentIsOldEnough(snapshot(), now)) return false;
  return delayedSnapshots.pick(now) === null;
}

/**
 * The snapshot every consumer is served, serialized.
 *
 * Live: the current snapshot plus its `display` stamp.
 *
 * Delayed, in this order:
 *  - if nothing in the current snapshot can be younger than the delay (a
 *    closed market, a quiet socket), it is served as it is;
 *  - otherwise the newest buffered snapshot at least the delay old;
 *  - otherwise (just after a restart) no quotes at all, stamped
 *    `warmingUp`. A price is shown late or not at all, never early.
 */
function displaySnapshotJson(now = Date.now()): string {
  const current = { ...snapshot(), display: displayStamp(DISPLAY) };
  // This machine's clock, so a page can tell how old the newest tick is without
  // trusting the visitor's. Live only: the delayed path compares what it sends.
  if (!delayedSnapshots) return JSON.stringify({ ...current, servedAt: new Date(now).toISOString() });
  if (currentIsOldEnough(current, now)) return JSON.stringify(current);
  const buffered = delayedSnapshots.pick(now);
  if (buffered) return buffered;
  return JSON.stringify({
    marketOpen: current.marketOpen,
    indices: [],
    sectors: [],
    stocks: [],
    etfs: [],
    commodities: [],
    display: displayStamp(DISPLAY, true),
  });
}

/**
 * `/quotes/cash`: every NSE share outside F&O, for the market map. Under the
 * same display policy as the main snapshot: late or not at all, never early.
 */
const delayedCash = DISPLAY_DELAY_MS > 0 ? new DelayedSnapshotBuffer(DISPLAY_DELAY_MS) : null;
function currentCash() {
  const rows = [...metaByKey].filter(([, m]) => m.kind === 'cash').map(([key, { meta }]) => {
    const quote = lastPrices.get(key);
    return cashRow(meta, toQuoteView(quote), quote);
  });
  return { rows, body: (list: typeof rows, now: number) => JSON.stringify({ marketOpen: isMarketOpen(new Date(now)), servedAt: new Date(now).toISOString(), display: displayStamp(DISPLAY), fields: CASH_FIELDS, rows: list }) };
}
function captureDelayedCash(now = Date.now()): void {
  const { rows, body } = currentCash();
  delayedCash?.capture(now, body(rows, now));
}
/** One answer for everyone who asks within two seconds. */
let cashAnswer: { at: number; json: string; gzip: Buffer } | null = null;
function cashSnapshot(now = Date.now()): { json: string; gzip: Buffer } {
  if (cashAnswer && now - cashAnswer.at < 2_000) return cashAnswer;
  const { rows, body } = currentCash();
  let json: string;
  if (!delayedCash) json = body(rows, now);
  else {
    const received = tickClock.lastAt();
    const newest = newestCashMs(rows);
    const oldEnough = (received === null || now - received >= DISPLAY_DELAY_MS) && (newest === null || now - newest >= DISPLAY_DELAY_MS);
    // Names without prices until something old enough is there.
    json = oldEnough ? body(rows, now) : (delayedCash.pick(now) ?? body(rows.map((r) => cashRow({ securityId: r[0], symbol: r[1], displayName: r[2] }, toQuoteView(null), { open: null, high: null, low: null, volume: null })), now));
  }
  cashAnswer = { at: now, json, gzip: gzipSync(json) };
  return cashAnswer;
}

let lastDelayedBroadcast: string | null = null;

function broadcast() {
  const json = displaySnapshotJson();
  // Delayed snapshots change once per capture, not per tick: do not re-send
  // the same one four times a second.
  if (delayedSnapshots) {
    if (json === lastDelayedBroadcast) return;
    lastDelayedBroadcast = json;
  }
  const payload = `data: ${json}\n\n`;
  for (const res of sseClients) res.write(payload);
}

// Ticks arrive far faster than any UI needs — the whole F&O universe fires
// many times a second. Serializing and pushing the entire snapshot on every
// tick is a firehose that janks the browser and stresses the SSE connection
// (which then flickers the market-status pill). Instead, mark the snapshot
// dirty on each tick and flush at a steady, bounded cadence: smooth,
// continuous updates without the per-tick storm.
const BROADCAST_MS = 300;
let dirty = false;
function scheduleBroadcast() {
  dirty = true;
}

let feedStatus = 'idle';
/**
 * Distribution, measured here at the source (see
 * packages/market-data/src/distribution): every response this bridge sends,
 * by consumer and route, and every tick it receives from Dhan.
 */
const distribution = new DistributionStats();
const tickClock = new TickClock();
let feedReason: string | undefined;
/** Which last-trade-time encoding the live connection settled on. Published
 *  on /status: the freshness gate is computed from these stamps, so which
 *  interpretation is in force is operational information, not trivia. */
let lttEncoding: string | null = null;

/**
 * The running WebSocket feed, or the promise of one.
 *
 * Two things this wrapper exists for:
 *
 *  - NO TOKEN IS NOT A CRASH. `startFeed` used to `process.exit(1)` when no
 *    token was available. Under a supervisor that restarts crashed processes
 *    that is a restart loop, every iteration re-downloading the scrip master
 *    and dialling Dhan for nothing. Now the HTTP server comes up, reports
 *    `feedStatus: auth-required`, and the feed starts on its own once a token
 *    appears.
 *
 *  - A RENEWED TOKEN REACHES THE SOCKET. `ensureToken` swaps a new token into
 *    the live connection (see `DhanMarketFeed.updateAccessToken`), so the daily
 *    renewal no longer needs a bridge restart.
 */
interface FeedHandle {
  subscribe(refs: unknown[], mode: 'quote' | 'full'): Promise<void>;
  unsubscribe(refs: unknown[]): Promise<void>;
  ensureToken(token: string): boolean;
  stop(): Promise<void>;
  /** The silence watchdog's view of the socket; null before the feed starts. */
  liveness(): FeedLiveness | null;
}

/**
 * How long the socket may send nothing at all (no tick, no ping) before it is
 * replaced. Dhan pings every 10s, market open or not. 0 turns the watchdog off.
 */
function feedSilenceTimeoutMs(): number {
  const configured = process.env.DHAN_FEED_SILENCE_MS?.trim();
  if (!configured) return DEFAULT_SILENCE_TIMEOUT_MS;
  const raw = Number(configured);
  if (raw === 0) return 0;
  // Below 15s a single late ping would trip it; treat that as a typo.
  return Number.isFinite(raw) && raw >= 15_000 ? raw : DEFAULT_SILENCE_TIMEOUT_MS;
}

/**
 * Upper bound on one Dhan REST call. `fetch` has no timeout of its own, so a
 * hung call used to hold its endpoint family's queue in the request
 * coordinator until the socket gave up, minutes later.
 */
const DHAN_REST_TIMEOUT_MS = (() => {
  const raw = Number(process.env.DHAN_REST_TIMEOUT_MS);
  return Number.isFinite(raw) && raw >= 1_000 ? raw : 15_000;
})();

/** Option legs asked for before the socket exists; replayed when it starts. */
const pendingSubscriptions: unknown[] = [];

async function startFeed(
  allInstruments: InstrumentMeta[],
  kindOf: (meta: InstrumentMeta) => QuoteKind,
  footprint: DhanFootprintHost | null,
): Promise<FeedHandle> {
  const clientId = process.env.DHAN_CLIENT_ID;
  if (!clientId) {
    // Configuration, not a credential: no amount of waiting fixes it.
    console.error('DHAN_CLIENT_ID is not set - the feed cannot start. Set it in the root .env.');
    process.exit(1);
  }

  let current: DhanMarketFeed | null = null;

  const begin = (accessToken: string): DhanMarketFeed => {
    console.log(`[dhan] starting feed with token source: ${dhanCredential.state().source}`);

    const feed = new DhanMarketFeed({
      accessToken,
      clientId,
      url: process.env.DHAN_FEED_URL,
      silenceTimeoutMs: feedSilenceTimeoutMs(),
      // `attachPingSignal` lets the watchdog see Dhan's pings, which is how it
      // tells a closed market (quiet, still pinged) from a dead connection.
      webSocketFactory: (url: string): WebSocketLike => attachPingSignal(new (WebSocket as any)(url)) as WebSocketLike,
    });

    // Once per connection, not per tick. A vendor change to the last-trade-time
    // encoding was invisible for months precisely because nothing said which
    // interpretation was in force; this line is what makes the next one obvious.
    feed.onLttSettled((encoding) => {
      lttEncoding = encoding;
      console.log(`[${new Date().toISOString()}] [dhan] last-trade-time decoded as ${encoding}`);
    });

    feed.onStatus((event) => {
      feedStatus = event.status;
      feedReason = event.reason;
      footprint?.onStatus(event);
      // Timestamp, close code and attempt number are all printed.
      //
      // Their absence is why a reconnect storm went undiagnosed across sessions:
      // the line used to read a bare "[dhan] reconnecting" with no clock, no
      // code and no attempt count, so a flap every second and a healthy retry
      // every thirty looked identical in the log, and a close that carried a
      // code (which is most of them — `reason` is usually empty) printed
      // nothing at all about why. A feed that cannot say why it dropped is a
      // feed nobody can fix.
      const parts = [`[${new Date().toISOString()}] [dhan] ${event.status}`];
      if (event.code !== undefined) parts.push(`code=${event.code}`);
      if (event.attempt) parts.push(`attempt=${event.attempt}`);
      if (event.reason) parts.push(`— ${event.reason}`);
      console.log(parts.join(' '));
    });

    // Keyed lookup instead of a linear scan. This runs on EVERY tick across the
    // whole subscribed universe (553 instruments at boot, plus option contracts
    // subscribed on demand), so an O(n) find here burned real CPU per tick.
    // One security can be tracked under two names; both get its ticks.
    const metaByRef = namesBySecurity(allInstruments);

    feed.onTick((tick) => {
      // Any tick at all, before the filters below: this is the "is Dhan still
      // delivering?" clock, not the per-instrument price store.
      tickClock.tick();
      footprint?.onTick(tick);
      // Option contracts are subscribed on demand and are deliberately not part
      // of `allInstruments` — their price is overlaid onto the option-chain
      // response (see optionLtpBySecurityId) rather than broadcast as a quote.
      // Any derivatives segment — NSE_FNO (NIFTY/BANKNIFTY/stocks) and BSE_FNO
      // (SENSEX/BANKEX) alike. Matching only NSE_FNO silently dropped every
      // SENSEX option tick.
      // `InstrumentRef` declares securityId/exchangeSegment optional (a
      // symbol-only ref is legal — see contracts/instrument-ref.ts), so both must
      // be narrowed before use. `isBrokerAddressable` is the contract's own type
      // guard for exactly this; without it this file does not compile, which is
      // why the bridge could not start.
      if (!isBrokerAddressable(tick.ref)) return;

      if (tick.ref.exchangeSegment.endsWith('_FNO')) {
        if (tick.ltp != null) optionLtpBySecurityId.set(tick.ref.securityId, tick.ltp);
        return;
      }
      const metas = metaByRef.get(`${tick.ref.exchangeSegment}:${tick.ref.securityId}`);
      if (!metas) return;
      // MERGE, never replace. The subscribe-time PREV_CLOSE packet carries only a
      // previous close, a Ticker packet only an LTP, and an out-of-session Quote
      // packet carries nothing at all — so each one has to add to what is known
      // rather than define it. Replacing here is what let a single empty packet
      // wipe a good price.
      const quote = footprint?.asQuote(tick) ?? tick;
      for (const meta of metas) observeTick(`${kindOf(meta)}:${meta.symbol}`, quote);
      // A share outside F&O is not in the snapshot that is pushed.
      if (metas.some((meta) => kindOf(meta) !== 'cash')) scheduleBroadcast();
    });

    feed
      .start()
      // The footprint's instruments are asked for once, in `full` mode: it holds everything a quote does.
      // Guard the combined subscription count against Dhan's 5,000-per-connection hard limit.
      .then(() => {
        const pending = pendingSubscriptions.splice(0) as never[];
        const quoteList = [...allInstruments.filter((i) => !footprint?.owns(i)), ...pending];
        const remaining = Math.max(0, 5_000 - quoteList.length);
        const fullList = footprint ? footprint.instruments.slice(0, remaining) : [];
        if (footprint && fullList.length < footprint.instruments.length) {
          console.warn(`[footprint] trimmed boot full subscriptions from ${footprint.instruments.length} to ${fullList.length} to stay within Dhan's 5,000-slot connection limit`);
        }
        return feed.subscribe(quoteList, 'quote').then(() => (fullList.length ? feed.subscribe([...fullList], 'full') : undefined));
      })
      .catch((err) => console.error('feed failed to start:', err));

    return feed;
  };

  const handle: FeedHandle = {
    async subscribe(refs, mode) {
      if (current) return current.subscribe(refs as never, mode);
      pendingSubscriptions.push(...refs);
    },
    async unsubscribe(refs) {
      if (current) return current.unsubscribe(refs as never);
      // Not started yet: drop them from the replay list instead.
      const ids = new Set((refs as Array<{ securityId?: string }>).map((r) => r.securityId));
      for (let i = pendingSubscriptions.length - 1; i >= 0; i--) {
        if (ids.has((pendingSubscriptions[i] as { securityId?: string }).securityId)) pendingSubscriptions.splice(i, 1);
      }
    },
    ensureToken(token) {
      if (!current) {
        current = begin(token);
        return true;
      }
      const swapped = current.updateAccessToken(token);
      if (swapped) console.log(`[${new Date().toISOString()}] [dhan] renewed token swapped into the live feed - reconnecting`);
      return swapped;
    },
    async stop() {
      if (current) await current.stop();
    },
    liveness() {
      return current ? current.liveness : null;
    },
  };

  const accessToken = await dhanCredential.get();
  if (accessToken && !dhanCredential.lapsed) {
    handle.ensureToken(accessToken);
  } else {
    feedStatus = 'auth-required';
    feedReason = lapsedCredentialFault() ?? `no usable Dhan access token - ${RENEW_HINT}`;
    console.error(`[dhan] feed not started: ${feedReason}. Waiting for a renewed token.`);
  }
  return handle;
}

// ---------------------------------------------------------------------------
// Historical candles — Dhan Data API (REST), the real OHLC history behind the
// TradingView (lightweight-charts) charts. Separate from the live WS feed:
// this is the charged, rate-limited (5 req/sec) Data API, so responses are
// cached briefly to survive a user flipping timeframes and React StrictMode's
// double-mount without burning the daily budget.
// ---------------------------------------------------------------------------

const DHAN_API = 'https://api.dhan.co/v2';
const CANDLE_CACHE_TTL_MS = 60_000;

interface CandleJson {
  timestamp: number; // epoch ms — frontend wraps in new Date()
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}
interface DhanChartResponse {
  timestamp?: number[];
  open?: number[];
  high?: number[];
  low?: number[];
  close?: number[];
  volume?: number[];
}

// The candle cache is now `candleGuard` (see below): same TTL, but it also
// coalesces concurrent identical reads and damps faults, which this plain Map
// could not — it was written only on the success path, so the one case that most
// needed damping had none. Kept as a named constant because the guard reads it.

// App CandleInterval -> Dhan intraday interval (minutes). '1d' uses the
// separate /charts/historical (daily) endpoint instead of /charts/intraday.
const INTRADAY_INTERVAL: Record<string, string> = { '1m': '1', '5m': '5', '15m': '15', '1h': '60' };

function instrumentTypeFor(meta: InstrumentMeta & { instrument?: string }): string {
  // An option contract carries its exact class (OPTIDX/OPTSTK) from the scrip
  // master; it cannot be inferred from the segment, so honour it when present.
  if (meta.instrument) return meta.instrument;
  if (meta.exchangeSegment === 'IDX_I') return 'INDEX';
  if (meta.exchangeSegment === 'NSE_EQ' || meta.exchangeSegment === 'BSE_EQ') return 'EQUITY';
  return 'FUTCOM';
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** IST calendar date (YYYY-MM-DD) for `d`, in NSE's own timezone rather than
 *  the server's/UTC's — matching every other date boundary in this file
 *  (see SESSION_WINDOWS, isWithinSession). */
function istYmd(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

/** IST midnight (00:00 IST, i.e. 18:30 UTC the previous day) of the date
 *  `daysAgo` days before `d`'s IST calendar date. */
function istMidnightDaysAgo(d: Date, daysAgo: number): Date {
  const base = new Date(`${istYmd(d)}T00:00:00+05:30`);
  return new Date(base.getTime() - daysAgo * 86_400_000);
}

/** Exchange session windows in IST minutes-from-midnight. NSE cash/index:
 *  09:15-15:30. MCX commodities run their own much longer evening session. */
const SESSION_WINDOWS: Record<string, { openMin: number; closeMin: number }> = {
  IDX_I: { openMin: 9 * 60 + 15, closeMin: 15 * 60 + 30 },
  NSE_EQ: { openMin: 9 * 60 + 15, closeMin: 15 * 60 + 30 },
  BSE_EQ: { openMin: 9 * 60 + 15, closeMin: 15 * 60 + 30 },
  // Equity derivatives keep cash-market hours; without these entries option
  // candles would fall through the "unknown segment" branch unfiltered.
  NSE_FNO: { openMin: 9 * 60 + 15, closeMin: 15 * 60 + 30 },
  BSE_FNO: { openMin: 9 * 60 + 15, closeMin: 15 * 60 + 30 },
  MCX_COMM: { openMin: 9 * 60, closeMin: 23 * 60 + 30 },
};

/**
 * True when an intraday candle falls inside its exchange's real trading
 * session (weekday, within session hours, IST).
 *
 * Dhan's intraday chart API appends a synthetic "current price" bar after
 * the close — flat OHLC, zero volume, timestamped hours past 15:30 (e.g.
 * 19:30 IST). Charting that stretched the time axis far beyond the session
 * and made every tick label look wrong. Real candles are unaffected; only
 * the out-of-session stub is dropped.
 */
function isWithinSession(timestampMs: number, exchangeSegment: string): boolean {
  const window = SESSION_WINDOWS[exchangeSegment];
  if (!window) return true; // unknown segment — don't silently discard its data
  const ist = new Date(new Date(timestampMs).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const day = ist.getDay();
  if (day === 0 || day === 6) return false; // no weekend sessions
  const minutes = ist.getHours() * 60 + ist.getMinutes();
  return minutes >= window.openMin && minutes <= window.closeMin;
}

/** Columnar Dhan response -> array-of-candle objects (Candle-shaped, ms ts).
 *  `sessionSegment` is set for intraday requests only — daily candles carry
 *  a date-only timestamp, so filtering those on time-of-day would drop
 *  every one of them. */
function toCandles(data: DhanChartResponse, sessionSegment?: string): CandleJson[] {
  const { timestamp, open, high, low, close, volume } = data;
  if (!Array.isArray(timestamp) || !open || !high || !low || !close) return [];
  const candles = timestamp.map((t, i) => ({
    timestamp: t * 1000,
    open: open[i],
    high: high[i],
    low: low[i],
    close: close[i],
    volume: volume?.[i] ?? 0,
  }));
  return sessionSegment ? candles.filter((c) => isWithinSession(c.timestamp, sessionSegment)) : candles;
}

/**
 * One authenticated Dhan REST call, with the credential lifecycle and the fault
 * taxonomy applied in the one place every caller goes through.
 *
 * Doing this per-call-site is how the old code ended up with three different
 * opinions about what a 4xx meant. Here there is one:
 *
 *   · no credential            → 'auth' fault, and NO upstream call. A request
 *                                with no token is a guaranteed 401 that spends
 *                                rate-limit budget to learn what we know.
 *   · Dhan refuses the token   → the credential is invalidated, so the very next
 *                                call re-reads it from source. This is the
 *                                automatic recovery that used to need a restart.
 *   · anything else non-2xx    → classified, thrown as a typed fault, never
 *                                flattened into an empty success.
 */
/**
 * Rate-limit backoff for every metered Dhan REST route.
 *
 * The option-chain family is bounded by `queueDhanCall`'s floor gap. The chart
 * routes never were, despite `/charts/intraday` being the hotter path — and
 * `UpstreamGuard` bounds duplicate and concurrent reads, not the rate across
 * DISTINCT keys, which is all a multi-symbol scan produces. The bridge's log
 * carried repeated DH-904 refusals on that route, and on the chain route
 * Dhan's blunter warning that further requests may result in the user being
 * blocked.
 *
 * See `RateLimitBreaker` for why this reacts to the vendor's answer rather
 * than guessing a floor gap per endpoint.
 */
const dhanCoordinator = new DhanRequestCoordinator({
  families: {
    charts: {
      minGapMs: Number(process.env.DHAN_CHARTS_MIN_GAP_MS ?? 220),
      maxWaitMs: Number(process.env.DHAN_CHARTS_QUEUE_MAX_WAIT_MS ?? 8_000),
    },
    optionchain: {
      minGapMs: 3_100,
      maxWaitMs: Number(process.env.DHAN_OPTION_QUEUE_MAX_WAIT_MS ?? 3_500),
    },
    companyinfo: {
      minGapMs: Number(process.env.DHAN_COMPANYINFO_MIN_GAP_MS ?? 250),
      maxWaitMs: Number(process.env.DHAN_COMPANYINFO_QUEUE_MAX_WAIT_MS ?? 6_000),
    },
  },
});

/**
 * Options for one metered POST.
 *
 * ── WHY `credentialHealthSignal` EXISTS ───────────────────────────────────
 *
 * `classifyDhanFault` maps 401, 403 and a body saying "not subscribed" to
 * 'auth', and the handler below then calls `dhanCredential.invalidate()`. That
 * is right for a token Dhan has stopped accepting, and WRONG for an endpoint
 * the account's PLAN does not include: those two are indistinguishable from the
 * status code, and only the first is a fact about the credential.
 *
 * The consequence of conflating them is severe and not obvious. `invalidate()`
 * moves the live token to `rejectedToken`; the next read re-resolves from
 * source, finds the SAME token (the operator has nothing to renew — it was
 * never broken), and `dhan-credential.ts` counts an unchanged token as a failed
 * attempt and re-arms the retry floor. `credentialBreaker()` then reports the
 * credential dead, so `upstreamBreaker` holds open for the candle and expiry
 * guards too. One view of a research page would stop candles and option chains
 * for the whole process, and `/status` would tell the operator to renew a
 * perfectly good token.
 *
 * So an endpoint whose refusal is plausibly about entitlement opts out of
 * signalling credential health. It costs nothing: credential death is detected
 * by the routes this process calls continuously, within seconds. A rarely
 * called, plan-gated endpoint is the worst available detector and the best
 * available source of false positives.
 *
 * Rate limiting is deliberately NOT opted out of — a 429 is a fact about the
 * shared budget regardless of which route provoked it.
 */
interface DhanPostOptions {
  /**
   * Whether an 'auth' refusal on this endpoint should mark the process-wide
   * credential bad. Defaults to true, which is every pre-existing call site.
   */
  credentialHealthSignal?: boolean;
  /**
   * Whether a 'no-market' classification is a real ANSWER for this endpoint.
   *
   * `classifyDhanFault` ends with 'no-market' for any 4xx it cannot place, and
   * the handler below returns `null` for it — correctly, for the derivatives
   * routes, where Dhan genuinely says "this security has no market under this
   * segment". For an endpoint with no such concept it is a misdiagnosis: a 400
   * rejecting a malformed request body would be returned as an empty answer,
   * logged nowhere (the `return` precedes the warn), and then cached by the
   * caller's guard as "nothing published for this company".
   *
   * That is the fault-versus-absence confusion this file's reliability layer
   * was written to end, so an endpoint that cannot mean "no market" opts out
   * and gets a typed fault carrying the status and body instead.
   */
  noMarketIsAnswer?: boolean;
}

async function dhanPost(endpoint: string, body: unknown, options: DhanPostOptions = {}): Promise<unknown> {
  const credentialHealthSignal = options.credentialHealthSignal ?? true;
  const noMarketIsAnswer = options.noMarketIsAnswer ?? true;
  const accessToken = await dhanCredential.get();
  if (!accessToken) {
    throw new DhanUpstreamError('auth', 0, dhanCredential.state().lastFault ?? 'no Dhan credential available', endpoint);
  }
  const lapsed = lapsedCredentialFault();
  if (lapsed) throw new DhanUpstreamError('auth', 0, lapsed, endpoint);

  let resp: Response;
  try {
    resp = await fetch(`${DHAN_API}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'access-token': accessToken,
        'client-id': process.env.DHAN_CLIENT_ID ?? '',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DHAN_REST_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const message = timedOut
      ? `Dhan did not answer within ${Math.round(DHAN_REST_TIMEOUT_MS / 1000)}s`
      : err instanceof Error
        ? err.message
        : String(err);
    throw new DhanUpstreamError('upstream', 0, message, endpoint);
  }

  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    const classified = classifyDhanFault(resp.status, detail);
    // An unplaceable 4xx on an endpoint with no "no market" concept is a fault
    // about the REQUEST, and must be reported as one. 'upstream' also carries
    // the short fault-cache window, so a fixed request body is retried in
    // seconds rather than being written off for the caller's whole TTL.
    const kind = classified === 'no-market' && !noMarketIsAnswer ? 'upstream' : classified;
    if (kind === 'no-market') {
      // Dhan's definitive "this security has no derivatives market under this
      // segment". Information about the instrument, so it is returned as an
      // answer rather than thrown — and the CALLER decides what an empty answer
      // means for its endpoint.
      return null;
    }
    if (kind === 'auth' && credentialHealthSignal) {
      // The load-bearing line. Marking the credential bad is what makes the
      // next request re-read the renewed token instead of presenting the dead
      // one forever.
      dhanCredential.invalidate(`${resp.status} ${detail.slice(0, 160)}`);
    } else if (kind === 'auth') {
      // Reported as a fault to this caller only. See `DhanPostOptions`: the
      // credential is not implicated, because this endpoint cannot tell a dead
      // token from a plan that does not include it.
      console.warn(
        `[dhan] ${endpoint} refused with ${resp.status}; not treated as a credential fault ` +
        `(likely a plan entitlement). Candles and chains are unaffected.`,
      );
    }
    console.warn(`[dhan] ${endpoint} ${resp.status} (${kind}): ${detail.slice(0, 200)}`);
    const fault = new DhanUpstreamError(kind, resp.status, detail.slice(0, 300), endpoint);
    // Remember a rate-limit refusal against ONLY its endpoint family so
    // a `/charts/*` DH-904 backoff never disables `/optionchain`.
    dhanCoordinator.noteError(endpoint, fault);
    throw fault;
  }

  dhanCoordinator.noteSuccess(endpoint);
  return resp.json();
}

/**
 * Per-family upstream circuit breaker check (`charts`, `optionchain`,
 * `companyinfo`, `other`): credential fault stops all families; a 429
 * rate-limit fault stops only the affected family.
 */
function upstreamBreaker(family: DhanEndpointFamily = 'other', consumer?: string): DhanUpstreamError | null {
  return credentialBreaker() ?? dhanCoordinator.isOpen(family, consumer);
}

/**
 * The breaker the guards consult: while the credential is known-dead, no key is
 * worth attempting, because the fault is per-process rather than per-symbol.
 * Damping it per-key would still admit one call per symbol per window.
 */
function credentialBreaker(): DhanUpstreamError | null {
  const lapsed = lapsedCredentialFault();
  if (lapsed) return new DhanUpstreamError('auth', 0, lapsed, 'credential');
  if (dhanCredential.healthy) return null;
  const state = dhanCredential.state();
  // Only hold the breaker open while a re-resolution is deliberately being
  // withheld. Outside that floor, let the call through: that attempt is what
  // re-reads the credential and recovers.
  if (state.retryingInMs === null) return null;
  return new DhanUpstreamError('auth', 0, state.lastFault ?? 'Dhan credential unavailable', 'credential');
}

async function fetchDhanCandles(
  meta: InstrumentMeta,
  interval: string,
  from: Date,
  to: Date,
  consumer = 'unknown',
): Promise<CandleJson[]> {
  const isDaily = interval === '1d';
  const body: Record<string, string> = {
    securityId: meta.securityId,
    exchangeSegment: meta.exchangeSegment,
    instrument: instrumentTypeFor(meta),
    fromDate: istYmd(from),
    toDate: istYmd(to),
  };
  if (!isDaily) {
    const mapped = INTRADAY_INTERVAL[interval];
    if (!mapped) throw new Error(`Unsupported candle interval: ${interval}`);
    body.interval = mapped;
  }

  const endpoint = isDaily ? '/charts/historical' : '/charts/intraday';
  const data = (await dhanCoordinator.schedule(
    'charts',
    () => dhanPost(endpoint, body),
    consumer,
  )) as DhanChartResponse | null;

  if (!data) return [];
  return toCandles(data, isDaily ? undefined : meta.exchangeSegment);
}

// ---------------------------------------------------------------------------
// Option chain — Dhan's Option Chain REST API (real strikes/OI/volume/IV/
// Greeks per underlying+expiry), proxied the same way as the historical
// candles above. Separate concerns from the live WS feed: this is spot
// price + derivatives data, POST-only, and rate-limited hard by Dhan (docs:
// no more than one call every ~3s) — so every call here is serialized
// through one queue with a floor gap, on top of a short response cache, so
// no burst of browser tabs/polls can ever exceed that regardless of traffic.
// ---------------------------------------------------------------------------

interface OptionUnderlying {
  securityId: string;
  /** IDX_I for indices (their own segment); NSE_FNO for stocks — Dhan's
   *  option chain always addresses the underlying by its equity security id
   *  but the *derivatives* segment, not NSE_EQ. */
  underlyingSeg: 'IDX_I' | 'NSE_FNO';
}

/** Full tradeable metadata for the /instrument route — everything an order
 *  management system needs before accepting an order (see resolveInstrumentMetadata). */
interface InstrumentMetadataOut {
  symbol: string;
  displayName: string;
  tradingSymbol: string;
  exchange: string;
  exchangeSegment: string;
  securityId: string;
  instrumentType: 'INDEX' | 'EQUITY' | 'ETF' | 'COMMODITY_FUT';
  isin: string | null;
  /** Lot size for trading THIS instrument as-is (cash equity/ETF = 1). */
  lotSize: number;
  /** Lot size for this underlying's option/future contracts — NIFTY 65,
   *  SENSEX 20, RELIANCE 500 — or null when it has no derivatives market.
   *  Always differs from `lotSize` above for cash instruments, and is the
   *  one an option order ticket must use. */
  derivativeLotSize: number | null;
  tickSize: number;
  /** ISO date — commodity futures only (their contract's expiry). */
  expiryDate: string | null;
}

interface DhanOptionLegRaw {
  last_price?: number;
  previous_close_price?: number;
  oi?: number;
  previous_oi?: number;
  volume?: number;
  previous_volume?: number;
  implied_volatility?: number;
  top_bid_price?: number;
  top_ask_price?: number;
  greeks?: { delta?: number; theta?: number; gamma?: number; vega?: number };
}
interface DhanOptionChainRaw {
  status: string;
  data?: { last_price?: number; oc?: Record<string, { ce?: DhanOptionLegRaw; pe?: DhanOptionLegRaw }> };
}

interface OptionLegOut {
  ltp: number;
  previousClose: number;
  oi: number;
  previousOi: number;
  volume: number;
  previousVolume: number;
  iv: number;
  bid: number;
  ask: number;
  delta: number | null;
  theta: number | null;
  gamma: number | null;
  vega: number | null;
}
interface OptionStrikeOut {
  strike: number;
  ce: OptionLegOut | null;
  pe: OptionLegOut | null;
}

const OPTION_CHAIN_MIN_GAP_MS = 3_100;
const OPTION_STREAM_STRIKES = 15;
const OPTION_QUEUE_MAX_WAIT_MS = Number(process.env.DHAN_OPTION_QUEUE_MAX_WAIT_MS ?? 3_500);

/** Whether Dhan's last answer to an option chain request was a fault. */
let optionChainDown = false;

function queueDhanCall<T>(fn: () => Promise<T>, consumer = 'unknown'): Promise<T> {
  return dhanCoordinator.schedule(
    'optionchain',
    async () => {
      try {
        const answer = await fn();
        optionChainDown = false;
        return answer;
      } catch (err) {
        optionChainDown = true;
        throw err;
      }
    },
    consumer,
  );
}

/**
 * Traded expiries for one underlying, or `[]` when it genuinely has no
 * derivatives market.
 *
 * ── THE BUG THIS FIXES ────────────────────────────────────────────────────
 *
 * This used to be `if (resp.status >= 400 && resp.status < 500) return []`. The
 * comment justified it correctly for ONE case — Dhan answers 4xx ("813 Invalid
 * SecurityId") for a cash-only stock, which really does mean "no option chain".
 *
 * But 401 and 429 are also 4xx. So a dead access token, or a burst of concurrent
 * users tripping Dhan's ~1-call-per-3s option-chain limit, reported that NIFTY
 * has no option chain — and the route cached that answer for five minutes and
 * served it to everyone. Downstream, `useExpiries` turned it into
 * `status: 'unavailable'` and the watch creator printed the self-contradiction
 * captured in the 2026-08-17 screenshots:
 *
 *   "NIFTY has no live option chain, so this watch will follow the underlying
 *    itself. Indices like NIFTY, BANKNIFTY, FINNIFTY and SENSEX have one."
 *
 * A message that argues with itself is the signature of exactly this class of
 * bug: code inferred a fact about the market from a failure of our own
 * plumbing. `classifyDhanFault` now makes that inference impossible — only
 * Dhan's genuine no-market answer reaches the `[]` return, and everything else
 * throws a typed fault that must be handled as a fault.
 */
async function fetchExpiryList(u: OptionUnderlying): Promise<string[]> {
  const json = (await dhanPost('/optionchain/expirylist', {
    UnderlyingScrip: Number(u.securityId),
    UnderlyingSeg: u.underlyingSeg,
  })) as { data?: string[] } | null;
  // `null` is `dhanPost`'s 'no-market' verdict — the one case the old blanket
  // 4xx branch was actually written for.
  if (!json) return [];
  return json.data ?? [];
}

/**
 * The expiry a request will ACTUALLY be served on, decided here rather than
 * trusted from the query string.
 *
 * ── WHY THE SERVER DECIDES THIS AT ALL ─────────────────────────────────────
 *
 * On 2026-08-19 a browser asked this bridge for `NIFTY 2026-08-18` — a series
 * that had expired the previous day — because its own state had gone stale. The
 * bridge did as it was told, Dhan returned nothing for a contract that no longer
 * trades, and the empty reply was rendered as "No live chain for NIFTY 18 Aug
 * right now", which reads as a market-data outage rather than a rolled-over
 * series.
 *
 * The frontend fix stops the stale request being SENT. This stops it being
 * SERVED, which is the half that survives a client we did not write, an old tab,
 * a bookmarked URL, or the next state bug of the same shape. The client is told
 * what happened (`requestedExpiry` vs `resolvedExpiry` on every response), so
 * "the server quietly gave me something else" is not a new way for the two to
 * disagree — it is the mechanism by which they are forced to agree.
 *
 * Costs one expiry-list read, which `expiryGuard` serves from a 5-minute cache
 * and collapses across concurrent callers, so the steady-state upstream cost of
 * this validation is zero.
 */
async function resolveRequestedExpiry(
  symbol: string,
  underlying: OptionUnderlying,
  requestedExpiry: string,
  consumer = 'unknown',
): Promise<ExpiryResolution> {
  const prevHits = expiryGuard.stats().hits;
  const raw = await expiryGuard.get(symbol.toUpperCase(), () => queueDhanCall(() => fetchExpiryList(underlying), consumer));
  dhanCoordinator.recordCacheOutcome(consumer, expiryGuard.stats().hits > prevHits);
  return resolveActiveExpiry({
    symbol: symbol.toUpperCase(),
    availableExpiries: raw,
    requestedExpiry,
  });
}

function toLegOut(raw: DhanOptionLegRaw | undefined): OptionLegOut | null {
  if (!raw) return null;
  const previousClose = raw.previous_close_price ?? 0;
  return {
    // Same invariant as every other instrument on this bridge: a contract that
    // has not printed a trade in the current session has no live premium, and
    // Dhan reports that as `last_price: 0`. Its last valid price is the
    // previous close, which is what a trader looking at a closed chain needs to
    // see. 0 survives only when the contract genuinely has no prior close
    // either — a strike listed today that has never traded.
    ltp: isValidPrice(raw.last_price) ? raw.last_price : previousClose,
    previousClose,
    oi: raw.oi ?? 0,
    previousOi: raw.previous_oi ?? 0,
    volume: raw.volume ?? 0,
    previousVolume: raw.previous_volume ?? 0,
    iv: raw.implied_volatility ?? 0,
    bid: raw.top_bid_price ?? 0,
    ask: raw.top_ask_price ?? 0,
    delta: raw.greeks?.delta ?? null,
    theta: raw.greeks?.theta ?? null,
    gamma: raw.greeks?.gamma ?? null,
    vega: raw.greeks?.vega ?? null,
  };
}

async function fetchOptionChain(u: OptionUnderlying, expiry: string): Promise<{ spot: number | null; strikes: OptionStrikeOut[] }> {
  const json = (await dhanPost('/optionchain', {
    UnderlyingScrip: Number(u.securityId),
    UnderlyingSeg: u.underlyingSeg,
    Expiry: expiry,
  })) as DhanOptionChainRaw | null;
  // No derivatives market — see fetchExpiryList. A FAULT, by contrast, now
  // throws out of `dhanPost` rather than arriving here as an empty chain.
  if (!json) return { spot: null, strikes: [] };
  const strikes = Object.entries(json.data?.oc ?? {})
    .map(([k, v]) => ({ strike: Number(k), ce: toLegOut(v.ce), pe: toLegOut(v.pe) }))
    .sort((a, b) => a.strike - b.strike);
  // `?? null` alone let Dhan's out-of-session `last_price: 0` through as a
  // spot of zero, which is where every strike's moneyness and the ATM anchor
  // were computed from. Absent is null here; the caller substitutes the
  // underlying's own last valid price.
  return { spot: isValidPrice(json.data?.last_price) ? (json.data?.last_price as number) : null, strikes };
}

/**
 * Load bounding for the two metered candle routes.
 *
 * `/optionchain` has had `optionChainInFlight` since it was written; `/candles`
 * never did, despite being the hotter route (every Sentinel observation reads
 * four series through it). Measured on 2026-08-17 against the running bridge:
 * 50 concurrent identical `/candles` requests produced 50 upstream Dhan calls,
 * and 8 sequential identical FAILING requests produced 8 more, because
 * `candleCache.set` ran only on the success path.
 *
 * The TTL matches the old `CANDLE_CACHE_TTL_MS` exactly, so nothing about
 * freshness changes — what changes is that concurrent callers now share one
 * call, and a fault costs one call instead of one per request. See
 * `UpstreamGuard`'s header for the full arithmetic.
 */
const candleGuard = new UpstreamGuard<CandleJson[]>({
  ttlMs: CANDLE_CACHE_TTL_MS,
  isOpen: () => upstreamBreaker('charts'),
});

/**
 * Closing chains put together from the contracts' daily bars, for the page to
 * show while Dhan's option chain is down. See `closing-chain.ts`.
 */
const closingChains = new ClosingChains({
  onFault: (err) => console.warn(`[option-chain] no closing chain: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`),
});

/** Reference data, so its own long TTL. Same guard, same fault damping. */
const expiryGuard = new UpstreamGuard<string[]>({
  ttlMs: 5 * 60_000,
  isOpen: () => upstreamBreaker('optionchain'),
});

/**
 * Company fundamentals. A six-hour TTL, which is not a tuning choice.
 *
 * `/data/companyinfo` answers with a quarterly filing: the shareholding
 * pattern carries its own `REPORTING_PERIOD` and changes four times a year,
 * and market cap / EPS move no faster than a session. So the cheapest correct
 * refresh interval is "much longer than anything a user will sit through", and
 * the thing worth protecting is the shared 5 req/sec Data-API budget this
 * process spends on candles and option chains for every StartOva user at once
 * (one designated Dhan account — see `dhan-credential.ts`).
 *
 * One security per upstream call is the API's own limit, so the guard is keyed
 * per symbol and concurrent readers of the same stock share one call.
 */
const COMPANY_INFO_TTL_MS = 6 * 60 * 60_000;
const companyInfoGuard = new UpstreamGuard<CompanyInfoOut | null>({
  ttlMs: COMPANY_INFO_TTL_MS,
  isOpen: () => upstreamBreaker('companyinfo'),
});

/**
 * Live news headlines from Dhan's `/data/newsheadline`.
 *
 * ── WHY THE BRIDGE AND NOT services/api ───────────────────────────────────
 *
 * This process already holds the Dhan credential (see `dhan-credential.ts`)
 * and already owns the shared Data-API rate budget. services/api holds
 * neither, so having IT call Dhan directly would mean a second copy of the
 * credential and a second, uncoordinated consumer of the same 5 req/sec.
 * `NewsService` fetches this route over localhost instead.
 *
 * ── THE ENTITLEMENT CAVEAT ────────────────────────────────────────────────
 *
 * `/data/newsheadline` is documented as a **Pro Traders Plan** endpoint. An
 * account without it gets a 4xx, which is why this call sets
 * `credentialHealthSignal: false`: a refusal here says nothing about whether
 * the token is alive, and marking the process-wide credential bad would take
 * quotes, candles and option chains down with it over a plan the account
 * never had. The route reports the fault and the newswire feeds carry on —
 * Dhan is one more source in `NewsService`, never the only one.
 *
 * Five minutes matches the RSS cache in `NewsService`: headlines move on the
 * order of minutes, and polling faster only re-reads the same list.
 */
const NEWS_TTL_MS = 5 * 60_000;
const newsGuard = new UpstreamGuard<DhanNewsItemOut[]>({
  ttlMs: NEWS_TTL_MS,
  isOpen: upstreamBreaker,
});

/**
 * One headline, as this bridge publishes it.
 *
 * `overallSentiment` is read off the wire and DELIBERATELY NOT carried. Dhan
 * labels each item BULLISH/BEARISH/NEUTRAL for a named stock, and republishing
 * that is the platform asserting what a headline MEANS for an instrument — a
 * short step from a recommendation, and the exact thing `NewsService`'s header
 * says needs a compliance review before it goes near a user. Reporting what
 * was published is not that. If the review ever happens, the field is one line
 * away; until then it must not leak through by accident.
 */
interface DhanNewsItemOut {
  id: string;
  title: string;
  summary: string;
  /** ISO-8601. Dhan sends a naive "YYYY-MM-DD HH:mm:ss" in IST. */
  publishedAt: string;
  /** Dhan's own category enum, e.g. COMPANIES / EQUITY_MARKETS / IPO. */
  category: string;
  /** The stock the item is about, when it names one. */
  stockName: string | null;
  symbol: string | null;
}

/**
 * Dhan's `publishDate` carries NO timezone — "2026-11-13 10:42:00" — and it is
 * exchange-local, i.e. IST. `new Date(...)` on that string is parsed as the
 * SERVER's local time, so the same headline would be stamped differently on a
 * laptop in Mumbai and a container in UTC, and on the latter every item would
 * read five and a half hours early. IST has no DST and India has one civil
 * offset, so the correct conversion is a fixed +05:30 — stated here rather
 * than inherited from wherever the process happens to run.
 */
function istTimestampToIso(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, sec] = match;
  const parsed = new Date(`${y}-${mo}-${d}T${h}:${mi}:${sec ?? '00'}+05:30`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

async function fetchDhanNews(limit: number): Promise<DhanNewsItemOut[]> {
  const json = (await dhanPost(
    '/data/newsheadline',
    {
      dhanClientId: process.env.DHAN_CLIENT_ID ?? '',
      categories: ['ALL'],
      limit,
    },
    // Pro Traders Plan endpoint — see the guard's header. A refusal here is
    // not evidence that the credential is dead.
    { credentialHealthSignal: false },
  )) as { data?: { latestNews?: unknown } } | null;

  const latest = json?.data?.latestNews;
  if (!Array.isArray(latest)) return [];
  if (latest.length === 0) return [];

  const out: DhanNewsItemOut[] = [];
  let kept = 0;
  for (const entry of latest) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const newsObject = (row.newsObject ?? {}) as Record<string, unknown>;

    const title = typeof newsObject.title === 'string' ? newsObject.title.trim() : '';
    // A headline with no title is not renderable, and inventing one from the
    // body would be writing the news rather than reporting it.
    if (!title) continue;

    const publishedRaw = typeof row.publishDate === 'string' ? row.publishDate : '';
    const publishedAt = publishedRaw ? istTimestampToIso(publishedRaw) : null;
    // An item whose timestamp cannot be read is DROPPED rather than stamped
    // with `now`: these are merged newest-first with the newswires, so a
    // fabricated "now" would not just be wrong, it would sort itself to the
    // top of the page.
    if (!publishedAt) continue;

    const symbol = typeof row.smSymbol === 'string' && row.smSymbol.trim() ? row.smSymbol.trim() : null;
    const stockName = typeof row.stockName === 'string' && row.stockName.trim() ? row.stockName.trim() : null;

    kept += 1;
    out.push({
      // Dhan publishes no id and no permalink, so identity is composed from
      // the fields that do distinguish an item. `NewsService` de-duplicates on
      // this, which is why it must not collapse across different headlines.
      id: `dhan:${publishedAt}:${symbol ?? 'mkt'}:${title.slice(0, 80)}`,
      title,
      summary: typeof newsObject.text === 'string' ? newsObject.text.trim().slice(0, 400) : '',
      publishedAt,
      category: typeof row.category === 'string' ? row.category : 'ALL',
      stockName,
      symbol,
    });
  }

  // Dhan answered with headlines and NOT ONE of them survived parsing. That is
  // not "no news": it means every item was rejected by the title or timestamp
  // check above, which in practice means the response shape has moved —
  // most likely `publishDate` no longer matching `istTimestampToIso`.
  //
  // Worth a loud line because the failure is otherwise invisible: an empty
  // array is indistinguishable from a quiet news day, and `NewsService` would
  // go on serving newswire headlines forever without anything suggesting the
  // Dhan source had silently stopped contributing.
  if (kept === 0) {
    const sample = (latest[0] as Record<string, unknown> | undefined)?.publishDate;
    console.warn(
      `[dhan] /data/newsheadline returned ${latest.length} item(s) but none were usable — ` +
        `the response shape may have changed (first publishDate: ${JSON.stringify(sample)})`,
    );
  }
  return out;
}

/** Dhan's `CO`/`RATIOS`/`SHP` sections, verbatim — every value a string, as
 *  the vendor sends them. Nothing is coerced here: the consumer owns parsing,
 *  so an unparseable value stays visible instead of becoming a silent 0. */
interface CompanyInfoOut {
  symbol: string;
  securityId: string;
  exchangeSegment: string;
  /** Section name → metric → raw string. Absent sections are absent keys. */
  sections: Record<string, Record<string, string>>;
  /** When THIS process called Dhan. The vendor stamps no time on the response,
   *  so this is the only freshness fact that exists, and it must travel. */
  fetchedAt: string;
}

/** Metric sections `/data/companyinfo` accepts. Anything else is rejected
 *  before it reaches Dhan rather than being forwarded and 400'd. */
const COMPANY_INFO_METRICS = new Set(['CO', 'RATIOS', 'SHP']);

/**
 * One equity's fundamental sections from Dhan.
 *
 * ## Parsed strictly, on purpose
 *
 * The published sample for this endpoint shows the `CO` section only, so the
 * exact shape of `RATIOS` and `SHP` inside `data` is an INFERENCE from the
 * documented response-parameter tables, not something this repository has seen
 * on the wire. Everything here therefore validates rather than assumes: a
 * section that is missing, not an object, or carries a non-string value is
 * dropped, and a response with no usable section at all returns null so the
 * caller reports "unavailable" instead of rendering an empty register.
 *
 * That is the same posture `fundamentals.contract.ts` takes — "we do not have
 * this number" must be representable and "we have a made-up number" must not.
 * A shareholding panel is the specific surface this matters most on: the page
 * it replaced showed a hardcoded 50.13% promoter holding for every company.
 */
async function fetchCompanyInfo(
  meta: { symbol: string; securityId: string; exchangeSegment: string },
  metrics: string[],
  consumer = 'unknown',
): Promise<CompanyInfoOut | null> {
  const json = (await dhanCoordinator.schedule(
    'companyinfo',
    () =>
      dhanPost(
        '/data/companyinfo',
        {
          securityId: meta.securityId,
          exchangeSegment: meta.exchangeSegment,
          instrument: 'EQUITY',
          metrics,
        },
        // No repository has made a real call to this endpoint, so a 403 here is at
        // least as likely to mean "not on this plan" as "token dead" — and the
        // request body itself is inferred from the docs. See `DhanPostOptions`.
        // `noMarketIsAnswer: false` for the same reason: a company either has a
        // filing or does not, so an unplaceable 4xx here is a rejected request and
        // saying "no shareholding published" about it would hide the real cause.
        { credentialHealthSignal: false, noMarketIsAnswer: false },
      ),
    consumer,
  )) as { data?: unknown } | null;

  const raw = json?.data;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  // Whether Dhan answered about these metrics AT ALL is a different fact from
  // whether the answer parsed, and the two need different outcomes: the first
  // is "no filing for this company", the second is "this shape is not what we
  // inferred". Recorded before parsing, because parsing is what loses it.
  const answered = metrics.filter((name) => name in (raw as Record<string, unknown>));

  const sections: Record<string, Record<string, string>> = {};
  for (const name of metrics) {
    const section = (raw as Record<string, unknown>)[name];
    if (!section || typeof section !== 'object' || Array.isArray(section)) continue;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(section as Record<string, unknown>)) {
      // Dhan documents every metric as a String. A number would still be
      // usable, so it is accepted and stringified; an object or null is a
      // shape we do not understand and is dropped rather than guessed at.
      if (typeof value === 'string') out[key] = value;
      else if (typeof value === 'number' && Number.isFinite(value)) out[key] = String(value);
    }
    if (Object.keys(out).length > 0) sections[name] = out;
  }

  if (Object.keys(sections).length === 0) {
    // Dhan named the sections but nothing inside them survived validation, so
    // the inference about their shape is wrong. Reported as a fault with the
    // keys actually seen — the single most useful thing to know when the first
    // real response arrives — rather than as "this company publishes nothing",
    // which would be cached for the TTL and look like a data gap.
    if (answered.length > 0) {
      const seen = answered
        .map((name) => {
          const section = (raw as Record<string, unknown>)[name];
          const keys =
            section && typeof section === 'object' && !Array.isArray(section)
              ? Object.keys(section as Record<string, unknown>).slice(0, 12).join(', ')
              : typeof section;
          return `${name}: ${keys || '(empty)'}`;
        })
        .join(' | ');
      throw new DhanUpstreamError(
        'upstream',
        200,
        `/data/companyinfo answered for ${meta.symbol} in an unrecognised shape (${seen})`,
        '/data/companyinfo',
      );
    }
    return null;
  }
  return {
    symbol: meta.symbol,
    securityId: meta.securityId,
    exchangeSegment: meta.exchangeSegment,
    sections,
    fetchedAt: new Date().toISOString(),
  };
}

/** How a fault is reported on the wire. See `describeFault`. */
interface FaultOut {
  fault: 'auth' | 'rate-limit' | 'upstream';
  error: string;
  /** True when only an operator can fix this — a renewed Dhan token. */
  needsOperator: boolean;
}

/**
 * Render a fault for a JSON route.
 *
 * The critical property: `fault` is present and named. Every consumer of this
 * bridge previously had to infer "did this fail, or is there genuinely no data"
 * from an empty array, and every one of them inferred it wrong at least once.
 * An explicit discriminator makes the correct handling checkable rather than
 * customary.
 */
function describeFault(err: unknown): FaultOut {
  if (err instanceof DhanUpstreamError) {
    return { fault: err.kind, error: err.message, needsOperator: err.needsOperator };
  }
  return { fault: 'upstream', error: err instanceof Error ? err.message : String(err), needsOperator: false };
}

/** Resolve when `port` can be bound on `host`; exit with a clear line when not. */
async function assertPortFree(port: number, host: string): Promise<void> {
  await new Promise<void>((resolveFree) => {
    const probe = http.createServer();
    probe.once('error', (err: NodeJS.ErrnoException) => {
      console.error(
        `[bridge] port ${host}:${port} is not available (${err.code ?? err.message}); another bridge is probably running. ` +
          'Not opening a Dhan connection.',
      );
      process.exit(1);
    });
    probe.listen(port, host, () => probe.close(() => resolveFree()));
  });
}

async function main(): Promise<void> {
  // Warm the credential before anything touches Dhan. Not load-bearing any
  // more — `dhanPost` resolves lazily and re-resolves on rejection — but it
  // surfaces a misconfigured token at boot rather than on the first request.
  await dhanCredential.get();
  const rows = await loadScripMaster();
  const { stocks, etfs, commodities, sectors, indexBySymbol, equityBySymbol, etfBySymbol, commodityRowBySymbol, derivativeLotSizeByUnderlying } =
    resolveUniverse(rows);
  // Every other share of NSE's main board (series EQ and BE), for the market map.
  const carried = new Set(stocks.map((m) => m.securityId));
  const cash: InstrumentMeta[] = [...equityBySymbol.values()]
    .filter((row) => !carried.has(row.securityId))
    .map((row) => ({ symbol: row.tradingSymbol.toUpperCase(), displayName: row.displayName || row.symbolName, securityId: row.securityId, exchangeSegment: 'NSE_EQ' as const }));
  const cashSymbols = new Set(cash.map((m) => m.symbol));
  const ALL_INSTRUMENTS: InstrumentMeta[] = [...INDEX_INSTRUMENTS, ...sectors, ...stocks, ...etfs, ...commodities, ...cash];
  const stockSymbols = new Set(stocks.map((m) => m.symbol));
  const etfSymbols = new Set(etfs.map((m) => m.symbol));
  const commoditySymbols = new Set(commodities.map((m) => m.symbol));
  const sectorSymbols = new Set(sectors.map((m) => m.symbol));

  // The exchange segment decides first. A bare symbol is not unique across
  // groups: NSE lists an ETF whose trading symbol is `SILVER`, the same name
  // as the MCX front-month contract. Checked by symbol alone, both landed on
  // `etf:SILVER`, so the ETF row carried the futures contract's name and id
  // while two instruments' ticks wrote one price, and MCX silver never
  // reached the commodities group.
  function kindOf(meta: InstrumentMeta): QuoteKind {
    if (meta.exchangeSegment === 'MCX_COMM') return 'commodity';
    if (stockSymbols.has(meta.symbol)) return 'stock';
    if (etfSymbols.has(meta.symbol)) return 'etf';
    if (commoditySymbols.has(meta.symbol)) return 'commodity';
    if (sectorSymbols.has(meta.symbol)) return 'sector';
    if (meta.exchangeSegment === 'NSE_EQ' && cashSymbols.has(meta.symbol)) return 'cash';
    return 'index';
  }

  /**
   * Resolves ANY symbol's option-chain underlying dynamically against the
   * full scrip master — not the curated live-feed lists above. This is what
   * makes "does X have options" a live question answered per-request (see
   * the two routes below), not a maintained whitelist/blacklist: every NSE
   * index and every NSE equity is checkable, and Dhan's own expirylist
   * response (empty vs non-empty) is the only thing that decides the answer.
   */
  function resolveOptionUnderlying(symbol: string): OptionUnderlying | null {
    const key = symbol.toUpperCase();
    const idx = indexBySymbol.get(key);
    if (idx) return { securityId: idx.securityId, underlyingSeg: 'IDX_I' };
    const eq = equityBySymbol.get(key);
    if (eq) return { securityId: eq.securityId, underlyingSeg: 'NSE_FNO' };
    return null;
  }

  /**
   * Full tradeable metadata for ANY symbol the bridge can resolve — the
   * one endpoint an order-management system needs before it can place an
   * order: lot size (quantity must be a multiple), tick size (price must be
   * a multiple), exchange/segment/security id (for broker-style routing),
   * ISIN. Sourced straight from the scrip-master rows already in memory —
   * no separate instrument catalog to keep in sync.
   */
  /**
   * Symbol/name search for Research, ranked: exact symbol, symbol prefix, name
   * prefix, name contains; companies before funds before indices.
   */
  function searchInstruments(
    q: string,
    limit: number,
  ): Array<{ symbol: string; name: string; exchange: string; instrumentType: 'EQUITY' | 'ETF' | 'INDEX'; isin: string | null }> {
    const hits: Array<{ rank: number; order: number; out: ReturnType<typeof searchInstruments>[number] }> = [];
    const consider = (map: Map<string, ScripMasterRow>, instrumentType: 'EQUITY' | 'ETF' | 'INDEX', order: number) => {
      for (const [symbol, row] of map) {
        const name = (row.displayName || row.symbolName || symbol).trim();
        const upper = name.toUpperCase();
        const rank = symbol === q ? 0 : symbol.startsWith(q) ? 1 : upper.startsWith(q) ? 2 : upper.includes(q) ? 3 : -1;
        if (rank < 0) continue;
        hits.push({ rank, order, out: { symbol, name, exchange: row.exchange, instrumentType, isin: row.isin ?? null } });
      }
    };
    consider(equityBySymbol, 'EQUITY', 0);
    consider(etfBySymbol, 'ETF', 1);
    consider(indexBySymbol, 'INDEX', 2);
    hits.sort((a, b) => a.rank - b.rank || a.order - b.order || a.out.symbol.localeCompare(b.out.symbol));
    return hits.slice(0, limit).map((h) => h.out);
  }

  function resolveInstrumentMetadata(symbol: string): InstrumentMetadataOut | null {
    const key = symbol.toUpperCase();
    const row = indexBySymbol.get(key) ?? etfBySymbol.get(key) ?? equityBySymbol.get(key) ?? commodityRowBySymbol.get(key);
    if (!row) return null;
    const instrumentType: InstrumentMetadataOut['instrumentType'] = indexBySymbol.has(key)
      ? 'INDEX'
      : etfBySymbol.has(key)
        ? 'ETF'
        : equityBySymbol.has(key)
          ? 'EQUITY'
          : 'COMMODITY_FUT';
    return {
      symbol: key,
      displayName: row.displayName || row.symbolName,
      tradingSymbol: row.tradingSymbol,
      exchange: row.exchange,
      exchangeSegment: row.exchangeSegment,
      securityId: row.securityId,
      instrumentType,
      isin: row.isin ?? null,
      lotSize: row.lotSize ?? 1,
      derivativeLotSize: derivativeLotSizeByUnderlying.get(key) ?? null,
      tickSize: row.tickSize ?? 0.05,
      // Only real for a commodity future — the master writes a "0001-01-01"
      // placeholder (not a blank) on index/equity/ETF rows to mean "no
      // expiry", which parses to a truthy Date; surfacing that would look
      // like a real expiry a millennium ago instead of "not applicable".
      expiryDate: instrumentType === 'COMMODITY_FUT' && row.expiryDate ? row.expiryDate.toISOString() : null,
    };
  }

  // Expiry lists are cached by `expiryGuard` (5-minute TTL, same as the Map it
  // replaces) so a FAULT can no longer be stored as "this symbol has no options".
  const optionChainCache = new Map<string, { at: number; payload: { spot: number | null; strikes: OptionStrikeOut[] } }>();
  // Just long enough to collapse concurrent callers (the chain table and the
  // contract chart both ask for the same underlying+expiry) onto one upstream
  // call, without holding a stale chain past the queue's own gap. Was 5s, which
  // stacked on top of the client's old 15s poll to make the chain visibly lag
  // the market.
  const OPTION_CHAIN_TTL_MS = 3_000;
  /**
   * When the chain's REST body (strikes, OI, volume) was fetched from Dhan, as
   * ISO. Every `/optionchain` answer that carries strikes says so, because a
   * cached or retained body can be older than the request: the websocket
   * overlay keeps premiums current, but OI and volume are only as new as this.
   * The daily options-positioning snapshot in services/api stores a chain only
   * when this is after the session's close.
   */
  const isoAt = (ms: number): string => new Date(ms).toISOString();
  /** In-flight upstream chain calls, so concurrent cache misses for the same
   *  underlying+expiry share one Dhan request instead of each enqueuing their
   *  own and tripping the rate limit. */
  const optionChainInFlight = new Map<string, Promise<{ spot: number | null; strikes: OptionStrikeOut[] }>>();
  /** Last non-empty chain per underlying+expiry. A rate-limited or failed
   *  refresh serves this (with live websocket prices overlaid) rather than an
   *  empty chain — a blank table reads as "the market stopped".
   *
   *  Stamped with `at` because one consumer of this map now has to answer
   *  "how old?" rather than only "is there one?": when the EXPIRY LOOKUP is
   *  what got shed, `decideDegradedChain` serves this chain without any
   *  upstream confirmation, and an unbounded version of that would keep
   *  pricing paper fills off one frozen chain for as long as the fault lasted.
   *  The refresh paths below are unaffected — they have a live answer in hand
   *  and only need the last good shape to overlay it onto. */
  const lastGoodChain = new Map<string, { at: number; payload: { spot: number | null; strikes: OptionStrikeOut[] } }>();

  // -------------------------------------------------------------------------
  // Per-contract option index. The scrip master already carries every listed
  // OPTIDX/OPTSTK contract with its own securityId, strike, option type and
  // expiry (~125k rows); resolveUniverse keeps only the distinct underlyings
  // (for lot sizes) and drops the contracts. This rebuilds that lost detail so
  // an individual strike can be addressed on the websocket feed.
  // Keyed `UNDERLYING|YYYY-MM-DD|strike|CE|PE`.
  // -------------------------------------------------------------------------
  interface OptionContract {
    securityId: string;
    /** NSE_FNO for NIFTY/BANKNIFTY/stocks, BSE_FNO for SENSEX/BANKEX. Taken
     *  from the row, never assumed — hardcoding NSE_FNO silently excluded every
     *  BSE contract (SENSEX) from both streaming and candles. */
    exchangeSegment: string;
    /** OPTIDX | OPTSTK — Dhan's historical API needs the exact instrument
     *  class, and it is not derivable from the segment alone. */
    instrument: string;
    /** Contract lot size + tick, straight from the scrip-master row, so the
     *  paper OMS can create an Instrument row addressing THIS contract (not the
     *  underlying) — see the /instrument/option route. */
    lotSize?: number;
    tickSize?: number;
    tradingSymbol: string;
    displayName: string;
  }
  const optionContractIndex = new Map<string, OptionContract>();
  /** The same contracts' expiry days, for when Dhan's own list cannot be read. */
  const contractExpiries = new ContractExpiries();
  for (const row of rows) {
    if (row.instrument !== 'OPTIDX' && row.instrument !== 'OPTSTK') continue;
    if (!row.expiryDate || row.strikePrice == null || !row.optionType) continue;
    const underlying = (row.underlyingSymbol || underlyingFromContractSymbol(row.tradingSymbol) || '').toUpperCase();
    if (!underlying) continue;
    const type = row.optionType.toUpperCase().startsWith('C') ? 'CE' : 'PE';
    // A stock's chain is the one of NSE (`OptionUnderlying`), and BSE lists options
    // on the same stock with other expiry days: those would open an empty chain.
    if (row.instrument === 'OPTIDX' || row.exchangeSegment === 'NSE_FNO') contractExpiries.add(underlying, row.expiryDate);
    optionContractIndex.set(`${underlying}|${ymd(row.expiryDate)}|${row.strikePrice}|${type}`, {
      securityId: row.securityId,
      exchangeSegment: row.exchangeSegment,
      instrument: row.instrument,
      lotSize: row.lotSize,
      tickSize: row.tickSize,
      tradingSymbol: row.tradingSymbol,
      displayName: row.displayName || row.symbolName,
    });
  }
  console.log(`[scrip-master] indexed ${optionContractIndex.size} option contracts for real-time per-strike ticks`);

  /** Resolve one contract's securityId. The scrip master's expiry is a parsed
   *  Date and Dhan's expiry list is a plain ISO day, so a timezone-driven
   *  off-by-one is possible — try the exact day first, then its neighbours,
   *  rather than silently failing to subscribe. */
  function optionContract(underlying: string, expiryIso: string, strike: number, type: string): OptionContract | null {
    const base = Date.parse(`${expiryIso}T00:00:00Z`);
    for (const offsetDays of [0, -1, 1]) {
      const day = ymd(new Date(base + offsetDays * 86_400_000));
      const hit = optionContractIndex.get(`${underlying.toUpperCase()}|${day}|${strike}|${type}`);
      if (hit) return hit;
    }
    return null;
  }

  /** The last close of the strikes around the price, from Dhan's charts, as far as it is there. */
  function closingChain(underlying: string, expiry: string, spot: number | null, consumer: string) {
    if (spot === null) return { chain: null, building: false };
    const prefix = `${underlying}|${expiry}|`;
    const strikes = () => {
      const listed: number[] = [];
      for (const key of optionContractIndex.keys()) if (key.startsWith(prefix)) listed.push(Number(key.split('|')[2]));
      return nearestStrikes(listed, spot);
    };
    const now = Date.now();
    const fromDate = istYmd(new Date(now - 10 * 86_400_000));
    const toDate = istYmd(new Date(now));
    return closingChains.ask(`${underlying}|${expiry}`, strikes, async (strike, type) => {
      const contract = optionContractIndex.get(`${prefix}${strike}|${type}`);
      if (!contract) return null;
      const body = { securityId: contract.securityId, exchangeSegment: contract.exchangeSegment, instrument: contract.instrument, expiryCode: 0, oi: true, fromDate, toDate };
      return (await dhanCoordinator.schedule('charts', () => dhanPost('/charts/historical', body), consumer)) as DailyBars | null;
    });
  }

  /** Websocket slots already spent, so re-requesting a chain doesn't re-send
   *  subscribe frames for strikes already streaming. Each leg remembers when
   *  a chain last wanted it; legs nobody has wanted for OPTION_LEG_IDLE_MS are
   *  released, so a long-running bridge no longer creeps toward Dhan's
   *  5,000-instrument limit (and replays every leg ever opened on reconnect). */
  const optionLegs = new OptionLegLedger();
  const optionLegSegment = new Map<string, string>();
  const OPTION_LEG_IDLE_MS = (() => {
    const raw = Number(process.env.DHAN_OPTION_LEG_IDLE_MS);
    return Number.isFinite(raw) && raw >= 60_000 ? raw : 30 * 60_000;
  })();
  // Assigned once DhanFootprintHost boots below (after port check).
  let footprintRef: DhanFootprintHost | null = null;
  setInterval(() => {
    const stale = optionLegs.sweep(Date.now(), OPTION_LEG_IDLE_MS);
    if (!stale.length) return;
    const refs = stale.map((securityId) => ({ securityId, exchangeSegment: optionLegSegment.get(securityId) ?? 'NSE_FNO' }));
    for (const id of stale) {
      optionLegSegment.delete(id);
      // A released leg stops ticking; its last price must not keep overriding
      // the REST price on the chain as if it were live.
      optionLtpBySecurityId.delete(id);
    }
    footprintRef?.unregisterByRef(refs);
    Promise.resolve(feed.unsubscribe(refs as never)).catch((err) =>
      console.error('[dhan] option unsubscribe failed:', err instanceof Error ? err.message : err),
    );
    console.log(`[dhan] released ${stale.length} idle option legs (${optionLegs.size} still streaming)`);
  }, Math.min(5 * 60_000, Math.max(30_000, OPTION_LEG_IDLE_MS / 2))).unref();

  /**
   * Subscribe the strikes around spot for one underlying+expiry so their prices
   * tick in real time. Bounded deliberately: a full chain can be 200+ strikes
   * (400+ legs) and the connection holds 5,000 subscriptions total, so only the
   * window a trader actually reads is streamed.
   */
  function ensureOptionSubscription(
    underlying: string,
    expiryIso: string,
    strikes: OptionStrikeOut[],
    spot: number | null,
  ): void {
    if (!strikes.length) return;
    const centre = spot ?? strikes[Math.floor(strikes.length / 2)].strike;
    const near = [...strikes].sort((a, b) => Math.abs(a.strike - centre) - Math.abs(b.strike - centre)).slice(0, OPTION_STREAM_STRIKES);

    const wanted: Array<{
      securityId: string;
      exchangeSegment: string;
      tradingSymbol: string;
      displayName: string;
      instrument: string;
      lotSize?: number;
      tickSize?: number;
      strike: number;
      optionType: 'CE' | 'PE';
    }> = [];
    for (const s of near) {
      for (const type of ['CE', 'PE'] as const) {
        const contract = optionContract(underlying, expiryIso, s.strike, type);
        if (contract) {
          wanted.push({
            securityId: contract.securityId,
            exchangeSegment: contract.exchangeSegment,
            tradingSymbol: contract.tradingSymbol,
            displayName: contract.displayName,
            instrument: contract.instrument,
            lotSize: contract.lotSize,
            tickSize: contract.tickSize,
            strike: s.strike,
            optionType: type,
          });
        }
      }
    }
    // Every leg in view is marked as still wanted; only the new ones are sent.
    const freshIds = new Set(optionLegs.touch(wanted.map((w) => w.securityId), Date.now()));
    const fresh = wanted.filter((w) => freshIds.has(w.securityId));
    if (!fresh.length) return;
    // Enforce single-connection slot budget before subscribing/registering Tier 3 legs.
    let toSubscribe = fresh;
    if (footprintRef) {
      const currentTotal =
        ALL_INSTRUMENTS.filter((i) => !footprintRef!.owns(i)).length + footprintRef.instruments.length;
      const room = footprintRef.availableSlots(currentTotal);
      if (room <= 0) {
        optionLegs.forget(fresh.map((f) => f.securityId));
        console.warn(`[footprint] skipped ${fresh.length} on-demand option legs: connection budget full (${currentTotal} subscribed)`);
        return;
      }
      if (fresh.length > room) {
        const dropped = fresh.slice(room);
        optionLegs.forget(dropped.map((f) => f.securityId));
        toSubscribe = fresh.slice(0, room);
        console.warn(`[footprint] capped on-demand option legs from ${fresh.length} to ${toSubscribe.length} (slot budget headroom)`);
      }
    }
    for (const f of toSubscribe) optionLegSegment.set(f.securityId, f.exchangeSegment);
    // Register newly streamed option contracts with the footprint recorder (Tier 3)
    // and request `full` packets so bid/ask/OI are available for estimated side splits.
    const mode = footprintRef ? 'full' : 'quote';
    if (footprintRef) {
      footprintRef.register(
        toSubscribe.map((f) => ({
          key: `${f.exchangeSegment}:${f.tradingSymbol.toUpperCase()}`,
          exchange: f.exchangeSegment as 'NSE_FNO' | 'BSE_FNO',
          symbol: f.tradingSymbol.toUpperCase(),
          name: f.displayName,
          tickSize: f.tickSize && f.tickSize > 0 ? f.tickSize / 100 : 0.05,
          exchangeSegment: f.exchangeSegment as 'NSE_FNO' | 'BSE_FNO',
          securityId: f.securityId,
          instrumentType: (f.instrument === 'OPTIDX' ? 'OPTIDX' : 'OPTSTK') as 'OPTIDX' | 'OPTSTK',
          underlying,
          expiry: expiryIso,
          strike: f.strike,
          optionType: f.optionType,
          lotSize: f.lotSize,
          priorityTier: 3,
        })),
      );
    }
    // Fire and forget: a failed subscribe must never fail the chain response
    // the user is waiting on — they still get REST prices, just not streaming.
    Promise.resolve(feed.subscribe(toSubscribe as never, mode)).catch((err) => {
      if (footprintRef) footprintRef.unregisterByRef(toSubscribe);
      optionLegs.forget(toSubscribe.map((f) => f.securityId));
      for (const f of toSubscribe) optionLegSegment.delete(f.securityId);
      console.error('[dhan] option subscribe failed:', err instanceof Error ? err.message : err);
    });
    // Counts only: the underlying and expiry come from the request.
    console.log(`[dhan] streaming ${toSubscribe.length} new option legs in ${mode} mode (${optionLegs.size} total)`);
  }

  /** Overlay real-time websocket prices onto a REST chain payload. The REST
   *  values stay authoritative for OI/IV/Greeks; only `ltp` is superseded, and
   *  only when a live tick actually exists for that leg. */
  function withLiveOptionPrices(
    underlying: string,
    expiryIso: string,
    payload: { spot: number | null; strikes: OptionStrikeOut[] },
  ): { spot: number | null; strikes: OptionStrikeOut[] } {
    // A closed market leaves the REST chain with no spot. The underlying is
    // tracked on this very bridge, so its last valid price is already known —
    // use it rather than serving a chain with no anchor (which the strike
    // selector reads as "centre on the middle of the list").
    const lastKnownSpot = toQuoteView(
      lastPrices.get(indexBySymbol.has(underlying) ? `index:${underlying}` : `stock:${underlying}`),
    ).ltp;
    return {
      spot: payload.spot ?? lastKnownSpot,
      strikes: payload.strikes.map((s) => {
        const apply = (leg: OptionLegOut | null, type: 'CE' | 'PE') => {
          if (!leg) return leg;
          const contract = optionContract(underlying, expiryIso, s.strike, type);
          const live = contract ? optionLtpBySecurityId.get(contract.securityId) : undefined;
          return live != null && live > 0 ? { ...leg, ltp: live } : leg;
        };
        return { strike: s.strike, ce: apply(s.ce, 'CE'), pe: apply(s.pe, 'PE') };
      }),
    };
  }

  // Register the tracked universe so `snapshot()` can name every instrument
  // from the first request, whether or not a price is known for it yet.
  //
  // ── WHAT THIS REPLACED, AND WHY ───────────────────────────────────────────
  //
  // This loop used to write a full quote per instrument with `ltp: 0`,
  // "so snapshot() is never empty on boot". It succeeded at that and created
  // the defect it was papering over: 553 fabricated zero prices, published as
  // real broker quotes, indistinguishable from an observation. With the market
  // closed no tick ever arrived to correct them, so the dashboard rendered
  // NIFTY 50, NIFTY BANK, FIN NIFTY, BSE SENSEX and INDIA VIX all at 0.00.
  //
  // Registration and observation are now separate things. The universe is
  // known here; prices arrive from the store, which starts out honestly empty
  // and is filled, in order of preference, by: the recovery file below, the
  // subscribe-time PREV_CLOSE packet Dhan sends for every instrument, the
  // historical-bar backfill, and then live ticks.
  for (const meta of ALL_INSTRUMENTS) {
    metaByKey.set(`${kindOf(meta)}:${meta.symbol}`, { meta, kind: kindOf(meta) });
  }

  // Recover the last valid price for every instrument observed before the last
  // shutdown. This is what makes a restart after the close come up showing the
  // previous session's prices instead of nothing.
  restoreLastPrices();
  restoreSavedChains();

  // Backfill the indices from the last traded session's bars.
  //
  // Third in line behind the recovery file and the websocket's own PREV_CLOSE
  // packet, and useful precisely when both are cold: a first-ever run, on a
  // weekend, before any packet has arrived. Ten days back rather than one, so
  // it still finds a session across a weekend or a run of exchange holidays —
  // the old 1-day window returned nothing at all on a Sunday, which is one of
  // the ways the zeros survived to reach the browser.
  //
  // Written as a BACKFILL, so it can only fill a gap. This is an async call
  // that regularly lands after the feed has already delivered a real tick, and
  // as a plain write it would have dragged a live price back to the last bar's
  // close — the store refuses that.
  const toDate = new Date();
  const fromDate = istMidnightDaysAgo(toDate, 10);
  // Sector indices are backfilled on the same terms as the headline ones.
  // Without this the Top Sectors grid comes up as nine dashes on a weekend or
  // a cold start — the same gap the headline cards had before this loop
  // existed. The key must carry the instrument's OWN kind, or the quote would
  // be filed under `index:` and never reach the sectors group.
  //
  // ── WHY THIS IS NOW PACED, AND WAS NOT BEFORE ─────────────────────────────
  //
  // This was a fire-and-forget loop that launched every backfill at once. At
  // five indices that was within Dhan's ~5 req/sec Data-API budget by luck
  // rather than design. Adding the sector indices takes it to thirteen
  // simultaneous `/charts/intraday` calls at boot, and `fetchDhanCandles` does
  // NOT go through `queueDhanCall` — only the option-chain family does. A
  // rate-limit refusal is not a local failure either: `dhanRateLimit.note`
  // pauses the WHOLE REST surface, so a burst here would have stalled candles
  // and option chains for every user of this process, at startup, for a
  // cosmetic weekend backfill.
  //
  // So they run one at a time with a floor gap. The whole sequence is still
  // fire-and-forget — nothing waits on it — it simply stops being a burst.
  const BACKFILL_GAP_MS = 250;
  const backfillFromBars = async (meta: InstrumentMeta): Promise<void> => {
    const candles = await fetchDhanCandles(meta, '5m', fromDate, toDate);
    if (!candles || candles.length === 0) return;
    const last = candles[candles.length - 1];
    const lastDay = istYmd(new Date(last.timestamp));
    // No previous close from these bars. This used to take the close of the
    // prior session's LAST 5-minute bar, which is not the exchange's
    // official close (NSE computes an index close from its constituents'
    // closing prices, not its last print). Measured 2026-12-19: SENSEX
    // 83,641.06 against an official 83,586.55, BANKNIFTY 63,610 against
    // 63,579.75, so every card's change was off. The daily-bar repair below
    // supplies the official close instead.
    const sameDay = candles.filter((c) => istYmd(new Date(c.timestamp)) === lastDay);
    lastPrices.backfill(`${kindOf(meta)}:${meta.symbol}`, {
      ltp: last.close,
      open: sameDay[0]?.open,
      high: Math.max(...sameDay.map((c) => c.high)),
      low: Math.min(...sameDay.map((c) => c.low)),
      close: last.close,
      volume: sameDay.reduce((sum, c) => sum + c.volume, 0),
      at: new Date(last.timestamp),
    });
    scheduleBroadcast();
  };
  void (async () => {
    for (const idx of [...INDEX_INSTRUMENTS, ...sectors]) {
      await backfillFromBars(idx).catch(() => undefined); // non-blocking fallback
      await new Promise((resolve) => setTimeout(resolve, BACKFILL_GAP_MS));
    }
  })();

  // Repair any price that has no previous close, from daily bars.
  //
  // The 2026-12-19 dashboard: a first run of this checkout, started on a
  // Saturday with no recovery file. Every stock, ETF and commodity got
  // Friday's price from its subscribe-time Quote packet, and nothing ever
  // supplied the previous close — no PREV_CLOSE packet arrived and no session
  // rolled. So all 584 rendered "–" for their change, and the recovery file
  // saved them that way. Indices come through here too: daily bars carry the
  // exchange's official close, which the 5-minute backfill above does not.
  //
  // On a normal start this finds nothing to do: the recovery file, the
  // PREV_CLOSE packet or the rollover has already filled every previous
  // close by the time it looks. It waits first so those get the chance.
  //
  // Paced one request at a time through the shared `charts` queue, with a gap,
  // so a user opening a chart meanwhile is served between these instead of
  // queueing behind ~600 of them (the queue rejects anything waiting > 8 s).
  // `fillPreviousClose` re-checks at write time, so a value that arrives while
  // this runs, or a session roll, always wins over the backfill.
  const PREV_CLOSE_BACKFILL_DELAY_MS = Number(process.env.DHAN_PREV_CLOSE_BACKFILL_DELAY_MS ?? 30_000);
  const PREV_CLOSE_BACKFILL_GAP_MS = Number(process.env.DHAN_PREV_CLOSE_BACKFILL_GAP_MS ?? 400);
  void (async () => {
    await new Promise((resolve) => setTimeout(resolve, PREV_CLOSE_BACKFILL_DELAY_MS));
    // A stock the exchange has just added to F&O has no price in the recovery
    // file, and outside market hours no tick comes. Its last session's bars say
    // it. Asked one by one, and only for a stock that still has none.
    for (const meta of stocks) {
      if (isValidPrice(lastPrices.get(`${kindOf(meta)}:${meta.symbol}`).ltp)) continue;
      await backfillFromBars(meta).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, PREV_CLOSE_BACKFILL_GAP_MS));
    }
    const missing = lastPrices
      .entries()
      .filter(([key, q]) => metaByKey.has(key) && !key.startsWith('cash:') && isValidPrice(q.ltp) && q.previousClose === null && q.session !== null);
    if (missing.length === 0) return;
    console.log(`[last-price] ${missing.length} instrument(s) have a price but no previous close; filling from daily bars`);
    let filled = 0;
    let failed = 0;
    for (const [key, quote] of missing) {
      const entry = metaByKey.get(key);
      if (!entry) continue;
      try {
        const now = new Date();
        const bars = await fetchDhanCandles(entry.meta, '1d', istMidnightDaysAgo(now, 15), now, 'prev-close-backfill');
        const previousClose = previousCloseFromDailyBars(bars, quote.session as string);
        if (previousClose !== null && lastPrices.fillPreviousClose(key, previousClose, quote.session as string)) {
          filled++;
          scheduleBroadcast();
        }
      } catch {
        failed++;
      }
      await new Promise((resolve) => setTimeout(resolve, PREV_CLOSE_BACKFILL_GAP_MS));
    }
    console.log(
      `[last-price] filled ${filled}/${missing.length} previous closes from daily bars` +
        (failed > 0 ? ` (${failed} request(s) failed; they stay "–" until the next session rolls)` : ''),
    );
    if (filled > 0) persistLastPrices();
  })();

  // The shares outside F&O that the feed has not priced after two minutes: a
  // first run, or a start while the exchange is shut. One daily-bar call gives
  // both the last price and the close before. One every 1.5 s at most, only while
  // the exchange is shut, and half an hour of rest at the first sign of a rate
  // limit: a map tile is never worth the budget of the charts.
  void (async () => {
    await new Promise((resolve) => setTimeout(resolve, 120_000));
    let filled = 0;
    for (const meta of cash) {
      const key = `cash:${meta.symbol}`;
      const held = lastPrices.get(key);
      if (isValidPrice(held.ltp) && held.previousClose !== null) continue;
      if (upstreamBreaker('charts')) await new Promise((resolve) => setTimeout(resolve, 30 * 60_000));
      if (isMarketOpen()) break; // from here on the ticks say it
      try {
        const now = new Date();
        const bars = await fetchDhanCandles(meta, '1d', istMidnightDaysAgo(now, 15), now, 'cash-backfill');
        const session = lastSessionFromDailyBars(bars);
        if (session) {
          lastPrices.backfill(key, session);
          const quote = lastPrices.get(key);
          const before = quote.session ? previousCloseFromDailyBars(bars, quote.session) : null;
          if (before !== null) lastPrices.fillPreviousClose(key, before, quote.session as string);
          filled++;
        }
      } catch (err) {
        if (err instanceof DhanUpstreamError && err.kind !== 'upstream') await new Promise((resolve) => setTimeout(resolve, 30 * 60_000));
      }
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
    if (filled > 0) {
      console.log(`[last-price] filled ${filled} share(s) outside F&O from daily bars`);
      persistLastPrices();
    }
  })();

  // Checkpoint the last valid prices so a restart recovers them. Every five
  // minutes while running, and once on the way out.
  setInterval(persistLastPrices, 5 * 60_000).unref();
  // Sooner than the prices: a chain is only here when somebody opened it, and a
  // stopped process on Windows runs no shutdown. Nothing is written without a change.
  setInterval(persistSavedChains, 60_000).unref();

  // Refuse to open a Dhan socket when another bridge already holds the port.
  // The socket used to open first and the process died on EADDRINUSE a moment
  // later; under a restart loop that was one extra Dhan connection per try,
  // against an account limit of five.
  await assertPortFree(PORT, process.env.DHAN_LIVE_HOST || '127.0.0.1');

  // Protect every bridge equity so ALL_INSTRUMENTS stays covered in Tier 0 and never duplicates
  // outside footprint's budget calculation. Indices, sectors and commodities stay external (quote-only).
  const protectedSecurityIds = new Set([...stocks, ...etfs, ...cash, ...commodities].map((m) => `${m.exchangeSegment}:${m.securityId}`));
  const reservedExternal = INDEX_INSTRUMENTS.length + sectors.length + commodities.length;
  const footprint = footprintRecorderOn()
    ? new DhanFootprintHost({
        rows: footprintRows,
        protectedSecurityIds,
        reservedExternal,
        marketOpen: isMarketOpen,
        token: () => dhanCredential.get(),
        // The same windows, cache and queue as /candles, so an NSE stock costs no second Dhan call.
        candles: ({ symbol, name, securityId, exchangeSegment }, tf) => {
          const interval = `${tf}m`;
          const fetchDays = candleFetchDays(5, true);
          const to = new Date();
          const meta = { symbol, displayName: name, securityId, exchangeSegment } as InstrumentMeta;
          return candleGuard.get(`${exchangeSegment}:${symbol}:${interval}:${fetchDays}`, () => fetchDhanCandles(meta, interval, istMidnightDaysAgo(to, fetchDays - 1), to, 'footprint'));
        },
      })
    : null;
  footprintRef = footprint;
  const footprintOptionRows = footprint ? footprintRows.filter((r) => r.instrument === 'OPTIDX' || r.instrument === 'OPTSTK') : [];
  footprintRows = [];
  const feed = await startFeed(ALL_INSTRUMENTS, kindOf, footprint);
  if (footprint && footprintOptionRows.length) {
    const recenter = () => {
      const spots = new Map<string, number>();
      for (const idx of ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX'] as const) {
        const held = lastPrices.get(`index:${idx}`);
        const price = held?.ltp && Number.isFinite(held.ltp) && held.ltp > 0 ? held.ltp : held?.prevClose;
        if (price != null && Number.isFinite(price) && price > 0) spots.set(idx, price);
      }
      const stockSpots = new Map<string, number>();
      for (const sym of footprint.pinnedStockUnderlyings) {
        const held = lastPrices.get(`stock:${sym}`);
        const price = held?.ltp && Number.isFinite(held.ltp) && held.ltp > 0 ? held.ltp : held?.prevClose;
        if (price != null && Number.isFinite(price) && price > 0) stockSpots.set(sym, price);
      }
      if (!spots.size && !stockSpots.size) return;
      const currentTotal = ALL_INSTRUMENTS.filter((i) => !footprint.owns(i)).length + footprint.instruments.length + optionLegs.size;
      footprint.recenterAtm(
        footprintOptionRows,
        spots,
        currentTotal,
        (added) => {
          Promise.resolve(feed.subscribe(added as never, 'full')).catch((err) => {
            footprint.unregisterByRef(added);
            console.error('[footprint] ATM subscribe failed:', err instanceof Error ? err.message : err);
          });
          console.log(`[footprint] pinned ${added.length} ATM index/stock option legs`);
        },
        (removed) => {
          Promise.resolve(feed.unsubscribe(removed as never)).catch((err) => {
            console.error('[footprint] ATM unsubscribe failed:', err instanceof Error ? err.message : err);
          });
          console.log(`[footprint] released ${removed.length} drifted option or lower-priority equity legs`);
        },
        stockSpots,
      );
    };
    setTimeout(recenter, 5_000).unref();
    setInterval(recenter, 30_000).unref();
  }

  // -- Credential watch ------------------------------------------------------
  // Every 30 s: if the token in .env is not the one we hold, re-read the
  // credential now (not at the next 5-minute proactive refresh), and make sure
  // the WebSocket is using whatever the credential now holds. This is what
  // turns "operator installed a new token" into "feed reconnected" with no
  // restart. Cheap: one small file read and a hash; Dhan is not called.
  const CREDENTIAL_WATCH_MS = Number(process.env.DHAN_CREDENTIAL_WATCH_MS ?? 30_000);
  let lastLapseLogged: string | null = null;
  setInterval(() => {
    void (async () => {
      try {
        const onDisk = readEnvFile(ENV_PATH, readFileSync)['DHAN_ACCESS_TOKEN'] ?? '';
        const held = dhanCredential.state().fingerprint;
        if (onDisk && tokenFingerprint(onDisk) !== held) await dhanCredential.refresh();
        const token = await dhanCredential.get();
        const lapsed = lapsedCredentialFault();
        if (token && !lapsed) {
          const wasWaiting = feedStatus === 'auth-required';
          if (feed.ensureToken(token) || wasWaiting) {
            if (wasWaiting) feedStatus = 'connecting';
            feedReason = undefined;
          }
          lastLapseLogged = null;
        } else if (lapsed && lastLapseLogged !== lapsed) {
          lastLapseLogged = lapsed;
          feedReason = lapsed;
          console.error(`[${new Date().toISOString()}] [dhan] ${lapsed}`);
        }
      } catch (err) {
        console.warn(`[dhan] credential watch failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  }, CREDENTIAL_WATCH_MS).unref();

  // Market can flip open/closed with no tick in between (e.g. right at 15:30);
  // re-broadcast on a timer too so the badge in the browser stays honest.
  setInterval(broadcast, 30_000);

  // Delayed display: keep a rolling record to serve from, and push the
  // delayed view as it moves forward (ticks do not drive it).
  if (delayedSnapshots) {
    captureDelayedSnapshot();
    captureDelayedCash();
    setInterval(captureDelayedCash, 60_000);
    setInterval(() => {
      captureDelayedSnapshot();
      broadcast();
    }, DELAY_CAPTURE_MS);
    console.log(`[bridge] display: prices delayed by ${DISPLAY.delayMinutes} min (via ${DISPLAY.via}); option chains withheld`);
  }

  // Flush coalesced ticks at a steady cadence (see scheduleBroadcast). Only
  // pushes when something actually changed, so a quiet/closed market stays
  // quiet instead of re-sending an identical snapshot four times a second.
  setInterval(() => {
    if (dirty) {
      dirty = false;
      broadcast();
    }
  }, BROADCAST_MS);

  // SSE keep-alive: a comment frame — ignored by EventSource, never reaches
  // onmessage — every 15s stops idle proxies/browsers from reaping a stream
  // that goes quiet between pushes, another source of the reconnect flicker.
  setInterval(() => {
    for (const res of sseClients) res.write(': keep-alive\n\n');
  }, 15_000);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);

    // Who was served what. Recorded when the response completes (or the
    // client goes away), with the status actually sent. Health probes are
    // infrastructure, not distribution, and are left out.
    const servedAt = Date.now();
    const consumer = consumerOf(req.headers);
    const route = routeOf(url.pathname);
    if (route !== '/health') {
      let recorded = false;
      const record = (status: number) => {
        if (recorded) return;
        recorded = true;
        distribution.record(consumer, route, status, Date.now() - servedAt);
      };
      res.once('finish', () => record(res.statusCode));
      // A stream that closes without finishing is a client leaving, which for
      // /stream is the normal end; for anything else it is a dropped request.
      res.once('close', () => record(res.writableFinished || route === '/stream' ? res.statusCode : 0));
    }

    // CORS: reflect an allowlisted origin instead of the previous `*`.
    //
    // Everything served here is public read-only market data, so `*` leaked
    // nothing today. It was still the wrong default: it makes every future route
    // on this server readable by script from any website, and this process is
    // unauthenticated, so CORS is the only thing standing between a browser on
    // any origin and whatever gets added here next. Combined with the web
    // origin's `/feed` allowlist, the normal path is now same-origin and this
    // header only matters for direct access in development.
    //
    // `Vary: Origin` because the response body is origin-independent but this
    // header is not — without it a shared cache can serve one origin's allowed
    // response to another origin.
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : null;
    if (origin && isAllowedFeedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    // No `Access-Control-Allow-Credentials`: this server has no sessions and no
    // cookies, and sending it would let a browser attach ambient credentials to
    // requests here.
    res.setHeader('X-Content-Type-Options', 'nosniff');

    // The bridge's own verdict, for the API's service probe and container
    // healthchecks. NOT on the web app's public /feed allowlist, and must stay
    // off it: the body names the internal services this bridge serves. Always 200 while this process answers — the verdict is in
    // the body — so a closed market or a dead token cannot restart-loop it.
    if (url.pathname === '/health') {
      const lastTickAt = tickClock.lastAt();
      const lastTickAgeMs = lastTickAt === null ? null : Date.now() - lastTickAt;
      const credential = dhanCredential.state();
      const marketOpen = isMarketOpen();
      const verdict = bridgeHealth({
        marketOpen,
        feedStatus,
        feedReason,
        lastTickAgeMs,
        credentialHealthy: credential.healthy && !dhanCredential.lapsed,
        credentialFault: lapsedCredentialFault() ?? credential.lastFault,
      });
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          status: verdict.status,
          reason: verdict.reason,
          marketOpen,
          feedStatus,
          feedReason: feedReason ?? null,
          lastTickAt: lastTickAt === null ? null : new Date(lastTickAt).toISOString(),
          lastTickAgeMs,
          ticksLastMinute: tickClock.perMinute(),
          // The silence watchdog: when the socket last sent anything (tick or
          // ping), and how many dead connections it has replaced.
          liveness: feed.liveness(),
          scripMaster: scripMasterInfo,
          optionLegs: { streaming: optionLegs.size, idleReleaseMs: OPTION_LEG_IDLE_MS },
          credential: {
            healthy: credential.healthy && !dhanCredential.lapsed,
            source: credential.source,
            lastFault: lapsedCredentialFault() ?? credential.lastFault,
            // Advisory, from the token's own `exp`: what the API's expiry
            // alerts read. /health is not on the public /feed allowlist.
            tokenExpiresAt: credential.tokenExpiresAt,
            minutesLeft: minutesUntil(credential.tokenExpiresAt),
            fingerprint: credential.fingerprint,
          },
          distribution: { since: new Date(distribution.since).toISOString(), consumers: distribution.snapshot() },
          coordinator: dhanCoordinator.stats(),
          lttEncoding,
          // Live or delayed, and who delivers the data (Task 9B).
          display: displayStamp(DISPLAY, displayWarmingUp()),
          universe: { stocks: stocks.length, etfs: etfs.length, commodities: commodities.length, cash: cash.length },
          // Price coverage, so "the dashboard shows no price" is answerable
          // without guessing. `known` counts instruments the bridge can quote
          // from a last valid price; `unpriced` are the ones it would render as
          // "—". Before the last-price store this was unanswerable — every
          // instrument reported a price, and 0.00 was one of them.
          lastPrices: {
            tracked: metaByKey.size,
            known: [...metaByKey.keys()].filter((k) => lastPrices.hasPrice(k)).length,
            // The shares outside F&O are many and some never trade: only counted.
            unpriced: [...metaByKey.keys()].filter((k) => !k.startsWith('cash:') && !lastPrices.hasPrice(k)),
            file: LAST_PRICE_FILE,
          },
          upstream: {
            candles: candleGuard.stats(),
            expiries: expiryGuard.stats(),
            optionQueueDepth: dhanCoordinator.stats().families.optionchain.queueDepth,
            coordinator: dhanCoordinator.stats(),
          },
        }),
      );
      return;
    }

    if (isFootprintRoute(url.pathname)) {
      answerFootprint(footprint, footprint?.recorder ?? null, url, res);
      return;
    }

    // Public: on the web app's /feed allowlist. See `publicBridgeStatus`.
    if (url.pathname === '/status') {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify(
          publicBridgeStatus({ marketOpen: isMarketOpen(), feedStatus, display: displayStamp(DISPLAY, displayWarmingUp()) }),
        ),
      );
      return;
    }

    if (url.pathname === '/quotes') {
      res.setHeader('Content-Type', 'application/json');
      res.end(displaySnapshotJson());
      return;
    }

    if (url.pathname === '/quotes/cash') {
      const { json, gzip } = cashSnapshot();
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Vary', 'Accept-Encoding');
      if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
        res.setHeader('Content-Encoding', 'gzip');
        res.end(gzip);
      } else res.end(json);
      return;
    }

    if (url.pathname === '/instrument') {
      res.setHeader('Content-Type', 'application/json');
      const symbol = url.searchParams.get('symbol') ?? '';
      const meta = resolveInstrumentMetadata(symbol);
      res.end(JSON.stringify({ instrument: meta }));
      return;
    }

    // Research symbol search over the scrip master already in memory: NSE
    // equities, ETFs and indices by symbol or name. Price-free, no Dhan call.
    // Only `services/api` calls it (the feed proxy does not expose it), and
    // the query and page are bounded here so no caller can pull the master.
    if (url.pathname === '/instruments/search') {
      res.setHeader('Content-Type', 'application/json');
      const q = (url.searchParams.get('q') ?? '').trim().toUpperCase().slice(0, 40);
      const askedFor = Number(url.searchParams.get('limit'));
      const limit = Number.isFinite(askedFor) && askedFor > 0 ? Math.min(Math.trunc(askedFor), 25) : 15;
      res.end(JSON.stringify({ results: q ? searchInstruments(q, limit) : [] }));
      return;
    }

    // Resolve ONE option contract's tradeable metadata (securityId, lot, tick,
    // Dhan instrument class) from the scrip master — what the paper OMS needs to
    // upsert an Instrument row addressing THAT contract rather than the
    // underlying. Deliberately price-free and un-rate-limited: the engine reads
    // the live premium from /optionchain (the same real source the UI uses).
    if (url.pathname === '/instrument/option') {
      res.setHeader('Content-Type', 'application/json');
      const symbol = (url.searchParams.get('symbol') ?? '').toUpperCase();
      const expiry = url.searchParams.get('expiry') ?? '';
      const strike = Number(url.searchParams.get('strike'));
      const type = (url.searchParams.get('type') ?? '').toUpperCase();
      if (!symbol || !expiry || !Number.isFinite(strike) || (type !== 'CE' && type !== 'PE')) {
        res.end(JSON.stringify({ instrument: null, error: 'symbol, expiry, strike and type are required' }));
        return;
      }
      const contract = optionContract(symbol, expiry, strike, type);
      if (!contract) {
        res.end(JSON.stringify({ instrument: null, error: 'contract not found in scrip master' }));
        return;
      }
      res.end(
        JSON.stringify({
          instrument: {
            securityId: contract.securityId,
            exchangeSegment: contract.exchangeSegment,
            dhanInstrument: contract.instrument,
            lotSize: contract.lotSize ?? derivativeLotSizeByUnderlying.get(symbol) ?? null,
            tickSize: contract.tickSize ?? 0.05,
            tradingSymbol: contract.tradingSymbol,
            displayName: contract.displayName,
            underlying: symbol,
            expiry,
            strike,
            optionType: type,
          },
        }),
      );
      return;
    }

    if (url.pathname === '/candles') {
      res.setHeader('Content-Type', 'application/json');
      const symbol = url.searchParams.get('symbol') ?? '';
      const interval = url.searchParams.get('interval') ?? '5m';
      if (interval !== '1d' && !INTRADAY_INTERVAL[interval]) {
        res.statusCode = 400;
        res.end(JSON.stringify({ candles: [], source: 'error', error: `unsupported interval '${interval}'; expected 1m, 5m, 15m, 1h or 1d` }));
        return;
      }
      const days = Math.max(1, Math.min(3650, Number(url.searchParams.get('days') || 5)));
      // `kind` picks one group when a symbol exists in two (the `SILVER` ETF
      // and MCX silver). Without it the first match wins, as before.
      const kind = url.searchParams.get('kind');
      const meta = ALL_INSTRUMENTS.find((i) => i.symbol === symbol && (!kind || kindOf(i) === kind));
      if (!meta) {
        res.end(JSON.stringify({ candles: [], source: 'none' }));
        return;
      }
      // Every request is rounded UP to one of a few fixed windows and sliced
      // back locally, so callers share upstream calls (SetupScanner days=5,
      // OutcomeResolver days=8, MarketWatch and web charts share one 8-day
      // fetch) and a public caller stepping through `days` cannot turn each
      // value into its own metered Dhan call. See candle-window.ts.
      const fetchDays = candleFetchDays(days, interval !== '1d');
      // Keyed by segment as well as symbol, so two instruments sharing a symbol never share cached candles.
      const cacheKey = `${meta.exchangeSegment}:${symbol}:${interval}:${fetchDays}`;
      const to = new Date();
      const requestedFromMs = istMidnightDaysAgo(to, days - 1).getTime();
      const from = istMidnightDaysAgo(to, fetchDays - 1);
      const prevHits = candleGuard.stats().hits;
      candleGuard
        .get(cacheKey, () => fetchDhanCandles(meta, interval, from, to, consumer))
        .then((allCandles) => {
          dhanCoordinator.recordCacheOutcome(consumer, candleGuard.stats().hits > prevHits);
          const sliced = fetchDays > days ? allCandles.filter((c) => c.timestamp >= requestedFromMs) : allCandles;
          if (DISPLAY_DELAY_MS > 0) {
            const shown = trimCandlesForDelay(sliced, interval, Date.now(), DISPLAY_DELAY_MS);
            res.end(JSON.stringify({ candles: shown, source: 'dhan', display: displayStamp(DISPLAY) }));
            return;
          }
          res.end(JSON.stringify({ candles: sliced, source: 'dhan' }));
        })
        .catch((err) => {
          res.end(JSON.stringify({ candles: [], source: 'error', ...describeFault(err) }));
        });
      return;
    }

    // Real OHLC for ONE option contract, straight from Dhan's historical API.
    // This replaces the Black-Scholes-derived stand-in the chart used to draw:
    // that series could only ever approximate the shape, and once its scale
    // anchor drifted from the live premium it rendered a visible cliff at the
    // last bar. Options are addressed exactly like any other instrument once
    // the contract's own securityId is known (see optionContractIndex).
    if (url.pathname === '/candles/option') {
      res.setHeader('Content-Type', 'application/json');
      const symbol = url.searchParams.get('symbol') ?? '';
      const expiry = url.searchParams.get('expiry') ?? '';
      const strike = Number(url.searchParams.get('strike'));
      const type = (url.searchParams.get('type') ?? '').toUpperCase();
      const interval = url.searchParams.get('interval') ?? '5m';
      if (interval !== '1d' && !INTRADAY_INTERVAL[interval]) {
        res.statusCode = 400;
        res.end(JSON.stringify({ candles: [], source: 'error', error: `unsupported interval '${interval}'; expected 1m, 5m, 15m, 1h or 1d` }));
        return;
      }
      const days = Math.max(1, Math.min(90, Number(url.searchParams.get('days') || 5)));

      if (!symbol || !expiry || !Number.isFinite(strike) || (type !== 'CE' && type !== 'PE')) {
        res.end(JSON.stringify({ candles: [], source: 'none', error: 'symbol, expiry, strike and type are required' }));
        return;
      }
      const contract = optionContract(symbol, expiry, strike, type);
      if (!contract) {
        res.end(JSON.stringify({ candles: [], source: 'none', error: 'contract not found in scrip master' }));
        return;
      }
      /**
       * Optional caller-supplied token, VERIFIED rather than trusted.
       *
       * A Sentinel watch stores the securityId it was created against (see the
       * WatchSession option-pair migration). Passing it here turns "the chart
       * and the engine resolve the same contract" from an assumption into a
       * checked fact: if the scrip master has since been re-indexed and this
       * strike now resolves elsewhere, the request FAILS instead of quietly
       * serving a different contract's bars under the caller's label.
       *
       * Omitting it keeps the original behaviour exactly — resolution by
       * (symbol, expiry, strike, type) — so every existing caller is unaffected.
       */
      const expectedId = url.searchParams.get('securityId');
      if (expectedId && expectedId !== contract.securityId) {
        res.end(
          JSON.stringify({
            candles: [],
            source: 'none',
            error: `securityId mismatch: ${symbol} ${expiry} ${strike} ${type} resolves to ${contract.securityId}, caller expected ${expectedId}`,
          }),
        );
        return;
      }
      const cacheKey = `opt:${contract.securityId}:${interval}:${days}`;
      const to = new Date();
      const from = new Date(to.getTime() - days * 86_400_000);
      // Same guard as `/candles`. This route matters as much: every observation
      // reads TWO option legs through it, so it is half of Sentinel's metered
      // footprint and had exactly the same "failures cost a call each" hole.
      candleGuard
        .get(cacheKey, async () => {
          return await fetchDhanCandles(
            {
              symbol,
              displayName: `${symbol} ${strike} ${type}`,
              securityId: contract.securityId,
              exchangeSegment: contract.exchangeSegment,
              instrument: contract.instrument,
            } as never,
            interval,
            from,
            to,
            consumer,
          );
        })
        .then((candles) => {
          if (DISPLAY_DELAY_MS > 0) {
            const shown = trimCandlesForDelay(candles, interval, Date.now(), DISPLAY_DELAY_MS);
            res.end(JSON.stringify({ candles: shown, source: 'dhan', display: displayStamp(DISPLAY) }));
            return;
          }
          res.end(JSON.stringify({ candles, source: 'dhan' }));
        })
        .catch((err) => {
          res.end(JSON.stringify({ candles: [], source: 'error', ...describeFault(err) }));
        });
      return;
    }

    /**
     * One equity's fundamental sections — the Dhan half of `/research`.
     *
     * Research's fundamentals source for NSE companies (owner decision
     * 2026-12-23: Dhan, not Twelve Data): `services/api` reads the overview,
     * ratios and shareholding pattern from here through
     * `DhanFundamentalsProvider`. This returns `fetchedAt` because Dhan dates
     * nothing, and the bridge's call time is the only honest freshness fact.
     *
     * NSE_EQ / BSE_EQ equities only, because that is the endpoint's own
     * `exchangeSegment` enum. An index, ETF or commodity is refused here
     * rather than sent upstream to fail.
     */
    if (url.pathname === '/companyinfo') {
      res.setHeader('Content-Type', 'application/json');
      const asked = (url.searchParams.get('symbol') ?? '').toUpperCase();
      // An older name (TATAMOTORS) is the company of its current one (TMCV).
      const symbol = LEGACY_STOCK_ALIASES.find((a) => a.symbol === asked)?.dhanTradingSymbol ?? asked;
      const requested = (url.searchParams.get('metrics') ?? 'CO,RATIOS,SHP')
        .split(',')
        .map((m) => m.trim().toUpperCase())
        .filter((m) => COMPANY_INFO_METRICS.has(m));

      if (requested.length === 0) {
        res.end(JSON.stringify({ info: null, error: 'metrics must name at least one of CO, RATIOS, SHP' }));
        return;
      }

      const meta = resolveInstrumentMetadata(symbol);
      if (!meta) {
        res.end(JSON.stringify({ info: null, error: `${symbol || '(blank)'} is not in the scrip master` }));
        return;
      }
      // `instrumentType` is this process's own classification, and the segment
      // is the exchange's. Both are checked: a symbol can sit in NSE_EQ and
      // still be an ETF, which has no company behind it to report on.
      if (meta.instrumentType !== 'EQUITY' || (meta.exchangeSegment !== 'NSE_EQ' && meta.exchangeSegment !== 'BSE_EQ')) {
        res.end(
          JSON.stringify({
            info: null,
            error: `company fundamentals cover cash-market equities only; ${meta.symbol} is ${meta.instrumentType} on ${meta.exchangeSegment}`,
          }),
        );
        return;
      }

      // Keyed by symbol AND the section set, so asking for SHP alone cannot be
      // served a cached CO-only answer (or vice versa) with sections missing.
      const key = `${meta.symbol}:${[...requested].sort().join(',')}`;
      // The guard's type includes null on purpose. `fetchCompanyInfo` returns
      // null for "Dhan published nothing usable for this company", which is a
      // settled answer rather than a fault, and caching it for the TTL is the
      // point — a company with no filing must not cost a Dhan call per page
      // view. Casting the null away would have cached it anyway, just without
      // saying so.
      companyInfoGuard
        .get(key, () =>
          fetchCompanyInfo(
            { symbol: meta.symbol, securityId: meta.securityId, exchangeSegment: meta.exchangeSegment },
            requested,
            consumer,
          ),
        )
        .then((info) => {
          res.end(JSON.stringify({ info: info ?? null }));
        })
        .catch((err) => {
          // Same discriminator as every other route here: a consumer must be
          // able to tell "Dhan publishes nothing for this company" from "the
          // call failed", because the first is a page state and the second is
          // an outage.
          res.end(JSON.stringify({ info: null, ...describeFault(err) }));
        });
      return;
    }

    if (url.pathname === '/news') {
      res.setHeader('Content-Type', 'application/json');
      // Dhan caps this endpoint at 50. Clamped rather than passed through, so
      // a caller asking for 500 gets the most the vendor allows instead of a
      // 4xx that looks like an outage.
      const askedFor = Number(url.searchParams.get('limit'));
      const limit = Number.isFinite(askedFor) && askedFor > 0 ? Math.min(Math.trunc(askedFor), 50) : 50;

      // Keyed by limit: a cached 50-item answer could serve a request for 10,
      // but not the other way round, and the guard does not slice.
      newsGuard
        .get(`news:${limit}`, () => fetchDhanNews(limit))
        .then((items) => {
          res.end(JSON.stringify({ items }));
        })
        .catch((err) => {
          // Same discriminator as every other route here. `NewsService` needs
          // to tell "Dhan is not on this plan / is down" from "Dhan published
          // nothing", because the first must not blank a page the newswires
          // can still fill.
          res.end(JSON.stringify({ items: [], ...describeFault(err) }));
        });
      return;
    }

    if (url.pathname === '/optionchain/expirylist') {
      res.setHeader('Content-Type', 'application/json');
      const symbol = url.searchParams.get('symbol') ?? '';
      const underlying = resolveOptionUnderlying(symbol);
      if (!underlying) {
        // Not a recognizable NSE index/equity symbol at all — frontend
        // falls back to the simulated expiry table. Whether a *recognized*
        // symbol actually has options is decided below, purely by what
        // Dhan's own expirylist call returns (empty vs non-empty).
        res.end(JSON.stringify({ expiries: [] }));
        return;
      }
      // Keyed on the UPPERCASED symbol. It was keyed on the raw query value, so
      // `?symbol=nifty` and `?symbol=NIFTY` were two entries and two upstream
      // calls against a limit that allows one call every ~3s.
      expiryGuard
        .get(symbol.toUpperCase(), () => queueDhanCall(() => fetchExpiryList(underlying), consumer))
        .then((raw) => {
          /**
           * Normalised and date-filtered HERE, on the way out — never on the way
           * into the cache.
           *
           * The distinction is the whole reason this route could serve a dead
           * contract: `expiryGuard` holds an entry for five minutes, and a list
           * filtered before storage would carry the trading date it was filtered
           * ON. Across an IST midnight — or simply across the 15:30 expiry-day
           * boundary into the next session — that cached list keeps offering a
           * series that has since stopped trading, and every client that trusts
           * it inherits the staleness. Filtering per response means the cache
           * holds what Dhan said and the answer is always judged against now.
           */
          const tradingDate = tradingDateIso();
          const expiries = liveExpiries(raw, tradingDate);
          res.end(
            JSON.stringify({
              expiries,
              // The active series, so a client has no reason to re-derive one.
              // Same function the workspace calls, so it cannot derive a
              // different one either.
              resolvedExpiry: expiries[0] ?? null,
              expirySource: expiries.length > 0 ? 'market_api' : 'none',
              tradingDate,
            }),
          );
        })
        .catch((err) => {
          // An empty list here is NOT "this symbol has no options" — that answer
          // comes only from `fetchExpiryList` returning `[]` on the success
          // path. The named fault is what stops the consumer concluding
          // otherwise, which is the 2026-08-17 "NIFTY has no live option chain"
          // bug at its source.
          //
          // The expiries themselves are still known: the scrip master lists every
          // contract of the exchange with its expiry. So a fault of Dhan's list
          // does not take the page's expiries away. `refreshFault`, not
          // `fault`, because the answer is usable. Only THIS route does it: the
          // chain route prices orders and keeps its own stricter rule for a list
          // it could not verify (`decideDegradedChain`).
          const tradingDate = tradingDateIso();
          const listed = liveExpiries(contractExpiries.list(symbol), tradingDate);
          if (listed.length > 0) {
            res.end(
              JSON.stringify({
                expiries: listed,
                resolvedExpiry: listed[0],
                expirySource: 'contract_master',
                tradingDate,
                refreshFault: describeFault(err).fault,
              }),
            );
            return;
          }
          res.end(JSON.stringify({ expiries: [], ...describeFault(err) }));
        });
      return;
    }

    if (url.pathname === '/optionchain') {
      res.setHeader('Content-Type', 'application/json');
      const symbol = url.searchParams.get('symbol') ?? '';
      const requestedExpiry = url.searchParams.get('expiry') ?? '';
      // `stream=0`: a one-off read (the daily options-positioning snapshot reads
      // ~200 chains after the close) that must not start streaming the window's
      // strikes; 200 windows of legs would crowd the websocket's 5,000 slots.
      const streamLegs = url.searchParams.get('stream') !== '0';
      // Delayed display (Task 9B): a chain is read on demand and has no
      // history to delay from, so none is shown rather than a live one. Checked
      // before any upstream call or leg subscription.
      if (DISPLAY_DELAY_MS > 0) {
        res.end(
          JSON.stringify({
            spot: null,
            strikes: [],
            requestedExpiry: requestedExpiry || null,
            fault: 'delayed-display',
            error: `Option chains are not shown while prices are delayed by ${DISPLAY.delayMinutes} minutes.`,
            display: displayStamp(DISPLAY),
          }),
        );
        return;
      }
      // `saved=1`: what the page can show, with its time, while there is no chain:
      // the last one Dhan sent, or, while Dhan's option chain is down, the last
      // close from its charts when that is newer. It stays in its own field and
      // `strikes` stays empty, so no reader that prices from `strikes` can take
      // an old premium for a current one.
      if (url.searchParams.get('saved') === '1') {
        const iso = normaliseExpiry(requestedExpiry);
        const sent = iso === null || iso < tradingDateIso() ? null : savedChains.get(symbol, iso, tradingDateIso());
        const answer = (saved: object | null, building: boolean) =>
          res.end(JSON.stringify({ spot: null, strikes: [], requestedExpiry: requestedExpiry || null, saved, building }));
        const asSent = sent && { spot: sent.spot, strikes: sent.strikes, chainAt: isoAt(sent.at), closingOf: null };
        if (iso === null || iso < tradingDateIso() || !optionChainDown || (sent && sent.at >= lastCloseBefore(Date.now()))) {
          answer(asSent, false);
          return;
        }
        const name = symbol.trim().toUpperCase();
        const spot = toQuoteView(lastPrices.get(indexBySymbol.has(name) ? `index:${name}` : `stock:${name}`)).ltp;
        const { chain, building } = closingChain(name, iso, spot, consumer);
        const newer = chain && chain.strikes.length > 0 && (!sent || sent.at < closeOf(chain.day));
        answer(newer ? { spot, strikes: chain.strikes, chainAt: isoAt(closeOf(chain.day)), closingOf: chain.day } : asSent, building);
        return;
      }
      const underlying = resolveOptionUnderlying(symbol);
      if (!underlying || !requestedExpiry) {
        res.end(JSON.stringify({ spot: null, strikes: [], requestedExpiry: requestedExpiry || null }));
        return;
      }

      /**
       * Validate before spending anything on the request.
       *
       * The order matters: resolution comes FIRST, and every cache key, upstream
       * call, websocket subscription and response field below is keyed on
       * `expiry` — the RESOLVED one — never on what the client asked for. Key any
       * one of them on the request instead and an auto-rolled response gets
       * filed under the dead contract's name, which is a stale-data bug wearing
       * the fix's clothes.
       */
      void resolveRequestedExpiry(symbol, underlying, requestedExpiry, consumer)
        .then((resolution) => {
          // Logged only when the answer differs from the question. A line per
          // poll on a 4-second cadence would bury the one that matters; the
          // rollover is the event worth a log, and it prints the same fields the
          // workspace prints for the same decision.
          if (resolution.autoRolled) console.info(describeExpiryResolution(resolution));

          const expiry = resolution.value;
          if (expiry === null) {
            // No live series at all. Deliberately NOT served from `lastGoodChain`
            // — the last good chain for an expired contract is exactly the stale
            // data this route now exists to refuse, and serving it is how the
            // client was left unable to tell a rolled-over series from a live one.
            res.end(
              JSON.stringify({
                spot: null,
                strikes: [],
                requestedExpiry,
                resolvedExpiry: null,
                expirySource: 'none',
                autoRolled: false,
                tradingDate: resolution.tradingDate,
              }),
            );
            return;
          }

          /** Stamped onto every response so the client can never disagree
           *  silently about which series it is looking at. */
          const provenance = {
            requestedExpiry,
            resolvedExpiry: expiry,
            expirySource: resolution.source,
            autoRolled: resolution.autoRolled,
            tradingDate: resolution.tradingDate,
          };

          const cacheKey = `${symbol}:${expiry}`;
          const cached = optionChainCache.get(cacheKey);
          if (cached && Date.now() - cached.at < OPTION_CHAIN_TTL_MS) {
            dhanCoordinator.recordCacheOutcome(consumer, true);
            // Serve the cached REST body but re-overlay live prices on the way out:
            // the cache exists to spare Dhan's rate limit, and it must never pin a
            // price for its whole TTL when a newer websocket tick already exists.
            res.end(JSON.stringify({ ...withLiveOptionPrices(symbol, expiry, cached.payload), ...provenance, chainAt: isoAt(cached.at) }));
            return;
          }
          dhanCoordinator.recordCacheOutcome(consumer, false);

          // Collapse concurrent misses onto ONE upstream call. Without this, several
          // widgets (or a fast poll) each enqueue their own Dhan request, and the
          // queue's rate limiting then starts returning empties — which blanked the
          // whole chain in the UI. Prices must never "stop".
          let pending = optionChainInFlight.get(cacheKey);
          if (!pending) {
            pending = queueDhanCall(() => fetchOptionChain(underlying, expiry), consumer).finally(() =>
              optionChainInFlight.delete(cacheKey),
            );
            optionChainInFlight.set(cacheKey, pending);
          }

          return pending
            .then((payload) => {
              // An empty result means rate-limited / no data right now, NOT that the
              // chain ceased to exist. Fall back to the last good one so the table
              // keeps rendering and keeps ticking off the websocket overlay.
              //
              // Safe to do here in a way it was not before: `cacheKey` now names
              // the RESOLVED expiry, so the fallback can only ever return the
              // last good chain for the series actually being served.
              if (!payload.strikes.length) {
                const lastGood = lastGoodChain.get(cacheKey);
                res.end(
                  JSON.stringify(
                    lastGood
                      ? { ...withLiveOptionPrices(symbol, expiry, lastGood.payload), ...provenance, chainAt: isoAt(lastGood.at) }
                      : { spot: null, strikes: [], ...provenance },
                  ),
                );
                return;
              }
              const fetchedAt = Date.now();
              optionChainCache.set(cacheKey, { at: fetchedAt, payload });
              lastGoodChain.set(cacheKey, { at: fetchedAt, payload });
              savedChains.put(symbol, expiry, payload, fetchedAt);
              // Start streaming this window's strikes so subsequent responses (and
              // the overlay above) carry real-time prices rather than REST-cadence ones.
              if (streamLegs) ensureOptionSubscription(symbol, expiry, payload.strikes, payload.spot);
              res.end(JSON.stringify({ ...withLiveOptionPrices(symbol, expiry, payload), ...provenance, chainAt: isoAt(fetchedAt) }));
            })
            .catch((err) => {
              const lastGood = lastGoodChain.get(cacheKey);
              if (lastGood) {
                // `refreshFault` says why the body is the retained one; not
                // `fault`, which consumers read as "nothing usable here".
                res.end(
                  JSON.stringify({
                    ...withLiveOptionPrices(symbol, expiry, lastGood.payload),
                    ...provenance,
                    chainAt: isoAt(lastGood.at),
                    refreshFault: describeFault(err).fault,
                  }),
                );
                return;
              }
              res.end(
                JSON.stringify({
                  spot: null,
                  strikes: [],
                  ...describeFault(err),
                  ...provenance,
                }),
              );
            });
        })
        .catch((err) => {
          // The expiry list itself could not be read — a named upstream fault,
          // not a statement about the contract.
          //
          // This is the ONE path on this route that used to answer `strikes: []`
          // without consulting `lastGoodChain`, and the omission was not
          // deliberate: the two branches above both fall back, and the
          // `resolvedExpiry === null` branch refuses on purpose because it has
          // a definitive answer that the series is dead. Here there is no
          // answer at all. Five-minute reference data was shed by the breaker
          // and a warm, healthy chain went unserved with it — which is how a
          // NIFTY 26050 CE order was rejected as having "no live price" on
          // 2026-12-08 while the chart showed ₹94.45 and the chain sat in
          // memory. See `decideDegradedChain` for why it is safe and where it
          // stops.
          const tradingDate = tradingDateIso();
          // Normalised once, here, and used for BOTH the lookup key and the
          // decision — the canonical resolver owns what a valid expiry is, and
          // `decideDegradedChain` deliberately does not repeat it.
          const iso = normaliseExpiry(requestedExpiry);
          const retained = iso === null ? undefined : lastGoodChain.get(`${symbol}:${iso}`);
          const decision = decideDegradedChain({
            expiry: iso,
            tradingDate,
            retainedAt: retained?.at ?? null,
            now: Date.now(),
          });
          // Always logged, both ways. A degraded answer that looks identical to
          // a healthy one on the wire is how this class of bug hides, and the
          // refusals are what explain a rejected order after the fact — there
          // was no log at all for the 2026-12-08 failure.
          // `iso`, not the raw query parameter: the canonical form is what the
          // cache key and every other log line use, and an unvalidated request
          // string does not belong in the log verbatim.
          console.warn(`${describeDegradedChain(symbol, iso ?? 'malformed', decision)} fault=${describeFault(err).fault}`);

          if (decision.serve && retained && iso !== null) {
            res.end(
              JSON.stringify({
                // Live websocket prices are overlaid as usual. The feed is a
                // separate connection from the REST surface the breaker is
                // shedding, so these premiums are typically current even though
                // the chain's shape is a few seconds old. `iso`, not the raw
                // request: `optionContract` keys the per-contract index on the
                // canonical form, so an unnormalised date would overlay nothing.
                ...withLiveOptionPrices(symbol, iso, retained.payload),
                requestedExpiry,
                resolvedExpiry: iso,
                // Honoured exactly as asked — no substitute series can reach
                // here, because the lookup above is keyed on the REQUESTED
                // expiry and a rolled-over series simply misses it.
                expirySource: 'requested',
                autoRolled: false,
                tradingDate,
                // The honest part of the stamp: the exchange's current expiry
                // list could not be read, so nothing confirmed this contract is
                // still listed. A client that cares can refuse to act on it.
                expiryVerified: false,
                degraded: true,
                retainedAgeMs: decision.ageMs,
                chainAt: isoAt(retained.at),
                expiryFault: describeFault(err),
              }),
            );
            return;
          }

          // Nothing serveable. Reported as a fault so the consumer keeps the
          // distinction `describeFault` exists to preserve: "the read failed"
          // is not "this contract has no price".
          res.end(
            JSON.stringify({
              spot: null,
              strikes: [],
              requestedExpiry,
              resolvedExpiry: null,
              expirySource: 'none',
              autoRolled: false,
              degradedRefusal: decision.serve ? null : decision.reason,
              ...describeFault(err),
            }),
          );
        });
      return;
    }

    if (url.pathname === '/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        // `no-transform` is the load-bearing part. Browsers always send
        // `Accept-Encoding: gzip`, and a proxy that honours it will gzip this
        // response — gzip buffers until its window fills, so a low-rate event
        // stream produces NOTHING at the client while appearing connected
        // (HTTP 200, EventSource.readyState OPEN, zero messages). curl hid the
        // bug for exactly as long as it took to test with a browser: curl does
        // not request compression by default, so it streamed fine end to end
        // while every real page sat on "LOADING" and fell back to mock prices.
        'Cache-Control': 'no-cache, no-transform',
        // Belt and braces for proxies that buffer regardless of no-transform
        // (nginx and several CDNs honour this one specifically).
        'X-Accel-Buffering': 'no',
        Connection: 'keep-alive',
      });
      res.write(`data: ${displaySnapshotJson()}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    res.writeHead(404).end();
  });

  // This bridge has NO authentication of its own — its entire security model is
  // "reachable only via the web origin's /feed allowlist" (see the header
  // docstring and apps/web/feed-proxy-routes.mjs). That model is only true if it
  // is actually bound to loopback. `server.listen(PORT)` bound 0.0.0.0/:: and so
  // published an unauthenticated market-data server to the whole LAN (verified
  // 2026-08-10). Bind loopback by default; a container that must expose it
  // behind the private network sets DHAN_LIVE_HOST=0.0.0.0 deliberately.
  const HOST = process.env.DHAN_LIVE_HOST || '127.0.0.1';
  // A bind that fails after the pre-flight (a race with another process) must
  // still stop the bridge cleanly, with the Dhan socket closed first.
  server.on('error', (err: NodeJS.ErrnoException) => {
    console.error(`[bridge] HTTP server error: ${err.code ?? err.message}`);
    void feed.stop().finally(() => process.exit(1));
  });
  server.listen(PORT, HOST, () => {
    console.log(`Dhan live-feed bridge listening on http://${HOST}:${PORT} (no DB, no auth — demo bridge only)`);
    console.log(`tracking ${ALL_INSTRUMENTS.length} instruments: ${INDEX_INSTRUMENTS.length} indices, ${sectors.length} sector indices, ${stocks.length} stocks, ${etfs.length} ETFs, ${commodities.length} commodities, ${cash.length} shares outside F&O`);
  });

  // Checkpoint before dying: the whole point of the recovery file is that the
  // prices observed in this run outlive it. SIGTERM too: `docker stop` and most
  // supervisors send SIGTERM, not SIGINT, so the final save used to be skipped.
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[${new Date().toISOString()}] [bridge] ${signal} - saving last prices and closing the feed`);
    persistLastPrices();
    persistSavedChains();
    await feed.stop().catch(() => undefined);
    await footprint?.stop().catch(() => undefined);
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('live-feed-server failed to start:', err);
  process.exit(1);
});
