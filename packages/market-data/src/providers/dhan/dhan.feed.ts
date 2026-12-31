import { MarketFeed, StatusHandler, TickHandler, TypedEmitter, Unsubscribe } from '../../contracts/feed';
import { InstrumentRef, isBrokerAddressable, refKey } from '../../contracts/instrument-ref';
import { FeedMode, FeedStatus, FeedStatusEvent, MarketTick } from '../../contracts/tick';
import { LttEncoding, LttLatch, parseFrame } from './dhan-binary-parser';

/**
 * DhanHQ Live Market Feed client.
 *
 * Built but NOT enabled — `MARKET_DATA_FEED` defaults to the simulator, and
 * this class throws if started without credentials. Per the Phase 1 brief the
 * infrastructure is built first; switching to it is a configuration change once
 * the licensing question in DHAN-MARKET-DATA-INTEGRATION.md §3.1 is settled.
 *
 * Protocol constraints encoded here, all from the DhanHQ v2 docs:
 *   · 5 concurrent connections per user, 5,000 instruments each
 *   · at most 100 instruments per subscribe message
 *   · server pings every 10s and closes the socket after 40s of silence
 *   · responses are little-endian binary (see dhan-binary-parser.ts)
 *   · disconnect code 805 = too many connections
 *
 * The WebSocket implementation is injected rather than imported so this package
 * stays dependency-free and the reconnect logic is testable without a network.
 */

/** The subset of the WebSocket API this client uses. */
export interface WebSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  readonly readyState: number;
  onopen: ((...args: unknown[]) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  /**
   * Called when the server sends a WebSocket ping. Optional: the browser-style
   * API has no ping event, so a factory that can see pings (Node's `ws`) wires
   * it with `attachPingSignal`. The silence watchdog only arms once a ping has
   * actually arrived, so a factory that cannot see pings never has a quiet but
   * healthy socket killed.
   */
  onping?: (() => void) | null;
  /** Drop the socket at once, without the close handshake. `ws` has it; a
   *  half-open TCP connection never answers a polite close. */
  terminate?(): void;
}

/**
 * Wire a Node `ws` socket's `ping` event to `onping`, so `DhanMarketFeed` can
 * tell a quiet socket (market closed, Dhan still pinging every 10s) from a
 * dead one (nothing at all). Sockets without an `on` method pass through as-is.
 */
export function attachPingSignal<T extends object>(socket: T): T & WebSocketLike {
  const s = socket as unknown as WebSocketLike & { on?: (event: string, fn: () => void) => void };
  if (typeof s.on === 'function') s.on('ping', () => s.onping?.());
  return socket as T & WebSocketLike;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export const DHAN_FEED_URL = 'wss://api-feed.dhan.co';
export const MAX_INSTRUMENTS_PER_MESSAGE = 100;
export const MAX_INSTRUMENTS_PER_CONNECTION = 5000;
export const MAX_CONNECTIONS = 5;

/** RequestCode values from the DhanHQ annexure. */
const REQUEST_CODE: Record<FeedMode, number> = { ticker: 15, quote: 17, full: 21 };
/**
 * Each kind of packet has its own code to end it. The Ticker code was sent for all of
 * them, so Dhan went on sending Quote and Full packets of what had been given back,
 * and their places on the connection stayed taken.
 */
const REQUEST_CODE_UNSUBSCRIBE: Record<FeedMode, number> = { ticker: 16, quote: 18, full: 22 };
const REQUEST_CODE_DISCONNECT = 12;

export interface DhanFeedOptions {
  accessToken: string;
  clientId: string;
  webSocketFactory: WebSocketFactory;
  url?: string;
  /** Backoff ceiling. Reconnect delay doubles from 1s up to this. */
  maxReconnectDelayMs?: number;
  maxReconnectAttempts?: number;
  /**
   * How long a connection must survive before it counts as healthy and the
   * backoff is allowed to reset. See `STABLE_CONNECTION_MS`.
   */
  stableConnectionMs?: number;
  /**
   * Backoff floor applied after the server rate-limits us (HTTP 429).
   * See `RATE_LIMIT_COOLDOWN_MS`.
   */
  rateLimitCooldownMs?: number;
  /**
   * Reconnect a socket that has sent nothing (no data, no ping) for this long.
   * Omit or 0 to disable. Dhan pings every 10s, so `DEFAULT_SILENCE_TIMEOUT_MS`
   * allows four missed pings. See `DEFAULT_SILENCE_TIMEOUT_MS`.
   */
  silenceTimeoutMs?: number;
  now?: () => Date;
}

/**
 * How long a connected socket may stay completely silent before it is treated
 * as dead and replaced.
 *
 * ── THE GAP THIS CLOSES ───────────────────────────────────────────────────
 *
 * Reconnects used to happen only when the socket CLOSED. A half-open TCP
 * connection (a NAT or proxy dropping state, a laptop sleeping) never closes:
 * the client keeps reporting "connected" while no tick arrives, `/health`
 * turns degraded, and nothing acts on it until a person restarts the bridge.
 * Dhan pings every 10s even when the market is shut, so 45s with neither a
 * packet nor a ping means the connection is gone, whatever the market hours.
 */
export const DEFAULT_SILENCE_TIMEOUT_MS = 45_000;

/** What the watchdog knows, for `/health`. */
export interface FeedLiveness {
  /** Last packet or ping on the current connection (ISO), null when none. */
  lastActivityAt: string | null;
  silenceTimeoutMs: number | null;
  /** True once a ping has been seen, which proves pings reach this client. */
  armed: boolean;
  /** Connections replaced because they went silent, since the process began. */
  silenceReconnects: number;
}

/**
 * How long a socket must stay open before the backoff counter is cleared.
 *
 * ── THE BUG THIS CONSTANT FIXES ───────────────────────────────────────────
 *
 * `onopen` used to reset `reconnectAttempt` to 0 unconditionally. That is
 * correct for a connection that then WORKS, and catastrophic for one that
 * opens and dies immediately: every flap reset the backoff to its 1s floor, so
 * the client never actually backed off. Measured on 2026-09-09 against Dhan:
 * 125 opens and 399 reconnects in 13 minutes, roughly ten handshakes a minute,
 * which Dhan answered with HTTP 429 — and the 429 closes fed straight back
 * into the same 1s retry. The loop was self-sustaining: it kept the rate limit
 * engaged, so a perfectly valid token refreshed mid-storm recovered nothing.
 *
 * Backoff must therefore be reset by EVIDENCE OF HEALTH, not by the mere fact
 * of a handshake succeeding. Thirty seconds is comfortably longer than the
 * flap interval being observed and far shorter than any real session.
 */
export const STABLE_CONNECTION_MS = 30_000;

/**
 * The minimum wait after the server says 429.
 *
 * A rate limit is not a transient network fault, and retrying it on the
 * ordinary 1s→2s→4s ladder is what turns one refusal into a storm. It is the
 * server telling us a rate — the only useful response is to stop asking for
 * appreciably longer than the ordinary ladder would.
 */
export const RATE_LIMIT_COOLDOWN_MS = 60_000;

export class DhanMarketFeed implements MarketFeed {
  readonly name = 'dhan';

  private socket: WebSocketLike | null = null;
  private _status: FeedStatus = 'idle';
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Set when stop() was called, so an in-flight close does not reconnect. */
  private stopping = false;
  /** When the current socket opened, for the stability test in `onclose`. */
  private openedAt: number | null = null;
  /** Set when the last close looked like a rate limit, to lengthen the wait. */
  private rateLimited = false;
  /**
   * How this connection encodes last-trade-time, latched from its first packet
   * that carries one, and reset on every reconnect so a vendor change during a
   * session is re-read rather than inherited.
   */
  private readonly ltt = new LttLatch();
  /** Whether this connection has already reported its LTT interpretation. */
  private lttReported = false;
  /** Last packet, ping or open on the current socket (epoch ms). */
  private lastActivityAt: number | null = null;
  /** A ping has arrived at least once, so the factory does wire pings. */
  private pingSeen = false;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private silenceReconnects = 0;

  private readonly subscriptions = new Map<string, { ref: InstrumentRef; mode: FeedMode }>();
  private readonly ticks = new TypedEmitter<MarketTick>();
  private readonly statuses = new TypedEmitter<FeedStatusEvent>();
  /** Fires once per connection, when the LTT encoding is first settled. */
  private readonly lttSettled = new TypedEmitter<LttEncoding>();
  private readonly now: () => Date;

  /**
   * The token presented on the NEXT handshake. Not read from `options`: a
   * WebSocket connection authenticates once, at the handshake, so a token
   * renewed while the feed runs only takes effect if something swaps it in and
   * reconnects. See `updateAccessToken`.
   */
  private accessToken: string;

  constructor(private readonly options: DhanFeedOptions) {
    this.now = options.now ?? (() => new Date());
    if (!options.accessToken || !options.clientId) {
      throw new Error('DhanMarketFeed requires accessToken and clientId — refusing to start unauthenticated.');
    }
    this.accessToken = options.accessToken;
  }

  /**
   * Swap in a renewed access token and reconnect with it.
   *
   * Dhan caps every token at one trading day, and the old feed reused the token
   * it was constructed with on every reconnect — so after a renewal the REST
   * side recovered (it re-reads the credential) while the socket kept dialling
   * with the dead token until the process was restarted.
   *
   * Returns false, and does nothing, when the token is unchanged — callers can
   * invoke this on every credential check without causing reconnects.
   * Subscriptions are kept and replayed on the new connection by `onopen`.
   */
  updateAccessToken(token: string): boolean {
    if (!token || token === this.accessToken) return false;
    this.accessToken = token;
    // A fresh credential is a fresh start: the backoff earned by the dead token
    // must not delay the first attempt with the good one. A rate-limit cooldown
    // is kept, though — that is about how often we dial, not about the token.
    this.reconnectAttempt = 0;
    if (this.stopping) return true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      // Closing triggers `onclose`, which schedules the reconnect (now with the
      // new token) through the normal backoff path — attempt 1, about a second.
      const socket = this.socket;
      try {
        socket.send(JSON.stringify({ RequestCode: REQUEST_CODE_DISCONNECT }));
      } catch {
        // Already closing; the close below is what matters.
      }
      socket.close();
    } else {
      void this.connect();
    }
    return true;
  }

  get status(): FeedStatus {
    return this._status;
  }

  get subscriptionCount(): number {
    return this.subscriptions.size;
  }

  async start(): Promise<void> {
    this.stopping = false;
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.clearWatchdog();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.send(JSON.stringify({ RequestCode: REQUEST_CODE_DISCONNECT }));
      } catch {
        // Socket may already be closing; a failed courtesy disconnect is not
        // worth surfacing as an error.
      }
      this.socket.close();
      this.socket = null;
    }
    this.setStatus('stopped');
  }

  async subscribe(refs: InstrumentRef[], mode: FeedMode): Promise<void> {
    const addressable = refs.filter(isBrokerAddressable);
    const unmapped = refs.length - addressable.length;
    if (unmapped > 0) {
      // Instruments without a securityId cannot be subscribed at all. Silently
      // dropping them would look like a feed outage for those symbols.
      this.setStatus(this._status, {
        reason: `${unmapped} instrument(s) skipped — no securityId/exchangeSegment; run the scrip master sync`,
      });
    }

    // Check the limit BEFORE storing anything. The refs used to be stored and
    // then the limit checked, so one over-limit call left the map above 5,000:
    // every later subscribe threw, and every reconnect replayed the whole
    // over-limit set to Dhan.
    const added = new Set<string>();
    for (const ref of addressable) {
      const key = refKey(ref);
      if (!this.subscriptions.has(key)) added.add(key);
    }
    const wouldHold = this.subscriptions.size + added.size;
    if (wouldHold > MAX_INSTRUMENTS_PER_CONNECTION) {
      throw new Error(
        `subscription count ${wouldHold} would exceed the ${MAX_INSTRUMENTS_PER_CONNECTION}-per-connection limit; ` +
          'nothing was subscribed (a connection pool is required)',
      );
    }
    // One kind of packet for each instrument: the other kind is ended first.
    this.end(addressable.filter((ref) => (this.subscriptions.get(refKey(ref))?.mode ?? mode) !== mode));
    for (const ref of addressable) this.subscriptions.set(refKey(ref), { ref, mode });
    if (this._status === 'connected') this.send(REQUEST_CODE[mode], addressable);
  }

  async unsubscribe(refs: InstrumentRef[]): Promise<void> {
    this.end(refs.filter(isBrokerAddressable));
  }

  /** Gives instruments back, each with the code of the packets it was asked for in. */
  private end(refs: InstrumentRef[]): void {
    const byMode = new Map<FeedMode, InstrumentRef[]>();
    for (const ref of refs) {
      const held = this.subscriptions.get(refKey(ref));
      if (!held) continue;
      this.subscriptions.delete(refKey(ref));
      const list = byMode.get(held.mode) ?? [];
      list.push(ref);
      byMode.set(held.mode, list);
    }
    if (this._status !== 'connected') return;
    for (const [mode, list] of byMode) this.send(REQUEST_CODE_UNSUBSCRIBE[mode], list);
  }

  onTick(handler: TickHandler): Unsubscribe {
    return this.ticks.on(handler);
  }

  onStatus(handler: StatusHandler): Unsubscribe {
    return this.statuses.on(handler);
  }

  // -------------------------------------------------------------------------

  private async connect(): Promise<void> {
    this.setStatus(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting', { attempt: this.reconnectAttempt });

    const url =
      `${this.options.url ?? DHAN_FEED_URL}?version=2` +
      `&token=${encodeURIComponent(this.accessToken)}` +
      `&clientId=${encodeURIComponent(this.options.clientId)}&authType=2`;

    try {
      const socket = this.options.webSocketFactory(url);
      this.socket = socket;

      socket.onopen = () => {
        // NOT `reconnectAttempt = 0`. A handshake succeeding proves the server
        // accepted the connection, not that the connection is usable — and
        // resetting here is precisely what let a flapping socket retry forever
        // at the 1s floor. The counter is cleared in `onclose` instead, and
        // only for a socket that survived `STABLE_CONNECTION_MS`.
        this.openedAt = Date.now();
        this.lastActivityAt = this.openedAt;
        this.rateLimited = false;
        // A new connection re-reads the vendor's encoding rather than inheriting
        // the last one: a change that happens between sessions must be seen.
        this.ltt.reset();
        this.lttReported = false;
        this.setStatus('connected');
        this.resubscribeAll();
        this.armWatchdog(socket);
      };

      socket.onmessage = (event) => {
        this.lastActivityAt = Date.now();
        this.handleMessage(event.data);
      };

      socket.onping = () => {
        this.lastActivityAt = Date.now();
        this.pingSeen = true;
      };

      socket.onerror = (event) => {
        const reason = describeError(event);
        // The handshake failure arrives here, not on `onclose` — `ws` reports
        // a rejected upgrade as "Unexpected server response: 429" and then
        // closes with 1006, which carries no code of its own. Remembering it
        // is the only way the close below can tell a rate limit from an
        // ordinary drop.
        if (/\b429\b/.test(reason)) this.rateLimited = true;
        this.setStatus('error', { reason });
      };

      socket.onclose = (event) => {
        this.socket = null;
        this.clearWatchdog();
        const heldFor = this.openedAt === null ? 0 : Date.now() - this.openedAt;
        this.openedAt = null;
        if (this.stopping) return;
        // Health is measured by SURVIVAL, so only a connection that lasted
        // clears the backoff. Anything shorter is a flap and must keep
        // escalating.
        const stable = this.options.stableConnectionMs ?? STABLE_CONNECTION_MS;
        if (heldFor >= stable) this.reconnectAttempt = 0;
        // 805 means we opened a sixth connection and the server dropped the
        // oldest. Reconnecting immediately would fight whatever else is
        // connected, so it is surfaced distinctly rather than retried blindly.
        const reason = event?.code === 805 ? 'connection limit exceeded (805) — another ingestor instance is likely running' : event?.reason;
        this.scheduleReconnect(reason, event?.code);
      };
    } catch (err) {
      this.setStatus('error', { reason: err instanceof Error ? err.message : String(err) });
      if (!this.stopping) this.scheduleReconnect(err instanceof Error ? err.message : String(err));
    }
  }

  /** What the silence watchdog knows, for an operator surface. */
  get liveness(): FeedLiveness {
    const timeout = this.options.silenceTimeoutMs;
    return {
      lastActivityAt: this.lastActivityAt === null ? null : new Date(this.lastActivityAt).toISOString(),
      silenceTimeoutMs: timeout && timeout > 0 ? timeout : null,
      armed: this.pingSeen && !!timeout && timeout > 0,
      silenceReconnects: this.silenceReconnects,
    };
  }

  private armWatchdog(socket: WebSocketLike): void {
    this.clearWatchdog();
    const timeout = this.options.silenceTimeoutMs;
    if (!timeout || timeout <= 0) return;
    const every = Math.max(250, Math.min(5_000, Math.floor(timeout / 3)));
    const timer = setInterval(() => this.checkSilence(socket, timeout), every);
    (timer as { unref?: () => void }).unref?.();
    this.watchdogTimer = timer;
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private checkSilence(socket: WebSocketLike, timeout: number): void {
    if (this.socket !== socket || this.stopping) {
      this.clearWatchdog();
      return;
    }
    // Until a ping has arrived we cannot tell "pings are not wired" from "the
    // socket is dead", and a quiet market produces no data. Never guess.
    if (!this.pingSeen || this.lastActivityAt === null) return;
    const silentFor = Date.now() - this.lastActivityAt;
    if (silentFor < timeout) return;

    this.clearWatchdog();
    this.silenceReconnects++;
    // Detach first so a late close from the dead socket cannot schedule a
    // second reconnect next to the one below.
    const openedAt = this.openedAt;
    const lastActivity = this.lastActivityAt;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    socket.onping = null;
    try {
      if (typeof socket.terminate === 'function') socket.terminate();
      else socket.close();
    } catch {
      // A socket that throws on close is already gone; the reconnect is what matters.
    }
    this.socket = null;
    this.openedAt = null;
    // Health is what the connection DELIVERED, not how long it stayed open: a
    // socket that opened and never sent a thing must keep escalating the backoff.
    const stable = this.options.stableConnectionMs ?? STABLE_CONNECTION_MS;
    if (openedAt !== null && lastActivity - openedAt >= stable) this.reconnectAttempt = 0;
    const reason = `no data or ping from Dhan for ${Math.round(silentFor / 1000)}s — replacing the connection`;
    this.setStatus('error', { reason });
    this.scheduleReconnect(reason);
  }

  private scheduleReconnect(reason?: string, code?: number): void {
    const maxAttempts = this.options.maxReconnectAttempts ?? Number.POSITIVE_INFINITY;
    if (this.reconnectAttempt >= maxAttempts) {
      this.setStatus('error', { reason: `giving up after ${this.reconnectAttempt} reconnect attempts: ${reason ?? 'unknown'}`, code });
      return;
    }
    this.reconnectAttempt++;
    const ceiling = this.options.maxReconnectDelayMs ?? 30_000;
    // Exponential backoff with jitter — without jitter, several instruments or
    // instances recovering together would retry in lockstep.
    const base = Math.min(ceiling, 1000 * 2 ** (this.reconnectAttempt - 1));
    // A rate limit overrides the ladder rather than riding it. The server has
    // stated a rate; continuing to probe every second or two is what keeps it
    // engaged, so the cooldown is a FLOOR the ordinary delay cannot undercut.
    const cooldown = this.options.rateLimitCooldownMs ?? RATE_LIMIT_COOLDOWN_MS;
    const floor = this.rateLimited ? cooldown : 0;
    const delay = Math.max(floor, Math.round(base * (0.5 + Math.random() * 0.5)));

    this.setStatus('reconnecting', {
      // `||` not `??`: a close event carries an EMPTY-STRING reason far more
      // often than an absent one, and `??` would let that through and print a
      // dangling dash instead of saying what happened.
      reason: this.rateLimited
        ? `${reason || 'rate limited (HTTP 429)'} — cooling down ${Math.round(delay / 1000)}s`
        : reason,
      code,
      attempt: this.reconnectAttempt,
    });
    // Clearing first is defensive but load-bearing: two closes arriving close
    // together (an error close chased by a socket close) would otherwise leave
    // two live timers, and from then on every cycle doubles the number of
    // connection attempts.
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => void this.connect(), delay);
  }

  private resubscribeAll(): void {
    // A reconnect starts with an empty server-side subscription set, so every
    // subscription must be replayed or the feed silently returns nothing.
    const byMode = new Map<FeedMode, InstrumentRef[]>();
    for (const { ref, mode } of this.subscriptions.values()) {
      const list = byMode.get(mode) ?? [];
      list.push(ref);
      byMode.set(mode, list);
    }
    for (const [mode, refs] of byMode) this.send(REQUEST_CODE[mode], refs);
  }

  private send(code: number, refs: InstrumentRef[]): void {
    if (!this.socket || refs.length === 0) return;
    for (const chunk of chunked(refs.filter(isBrokerAddressable), MAX_INSTRUMENTS_PER_MESSAGE)) {
      this.socket.send(
        JSON.stringify({
          RequestCode: code,
          InstrumentCount: chunk.length,
          InstrumentList: chunk.map((r) => ({ ExchangeSegment: r.exchangeSegment, SecurityId: r.securityId })),
        }),
      );
    }
  }

  private handleMessage(data: unknown): void {
    const buf = toBuffer(data);
    if (!buf) return;

    const receivedAt = this.now();
    // Decode with the encoding this connection has already latched; the first
    // frame has none yet and each packet classifies itself, which is correct on
    // its own (see `classifyLtt`). The latch only stops a freak packet from
    // flipping the interpretation mid-session.
    for (const packet of parseFrame(buf, receivedAt, this.ltt.encoding ?? undefined)) {
      if (packet.kind === 'tick') {
        if (packet.lttEpochSeconds !== undefined) {
          this.ltt.observe(packet.lttEpochSeconds, receivedAt);
          if (this.settledLttJustNow()) this.lttSettled.emit(this.ltt.encoding as LttEncoding);
        }
        // The wire carries no symbol — only (segment, securityId). The ingestor
        // resolves that against Instrument; emitting as-is keeps this class
        // free of any database concern.
        this.ticks.emit(packet.tick);
      } else if (packet.kind === 'disconnect') {
        this.setStatus('error', { reason: `feed sent disconnect code ${packet.code}`, code: packet.code });
      }
    }
  }

  /**
   * How this connection is reading last-trade-time, or null before the first
   * packet that carries one. Exposed so an operator surface can state the
   * interpretation rather than leaving it to be inferred from tick ages.
   */
  get lttEncoding(): LttEncoding | null {
    return this.ltt.encoding;
  }

  /** Notified once per connection with the interpretation this feed settled on.
   *  Subscribe to log it; read `lttEncoding` to display it. */
  onLttSettled(handler: (encoding: LttEncoding) => void): Unsubscribe {
    return this.lttSettled.on(handler);
  }

  /** Packets whose own reading disagreed with the latched one. Non-zero means
   *  the feed is mixing encodings and the latch is masking it. */
  get lttDisagreementCount(): number {
    return this.ltt.disagreementCount;
  }

  /**
   * Has this connection's LTT interpretation just been settled?
   *
   * True exactly once per connection, so the caller can report it once rather
   * than per tick — a per-tick line is unreadable and therefore unread, which
   * is how a 5h30m offset survived for months.
   *
   * Reported through a RETURN VALUE rather than a status event: `FeedStatusEvent.reason`
   * is documented as present on `error` and on `reconnecting` after a failure,
   * and the bridge publishes it on `/status`. Putting an informational string
   * there would make a healthy connection carry what reads as a fault.
   */
  private settledLttJustNow(): boolean {
    if (this.lttReported || !this.ltt.encoding) return false;
    this.lttReported = true;
    return true;
  }

  private setStatus(status: FeedStatus, extra: Partial<FeedStatusEvent> = {}): void {
    this._status = status;
    this.statuses.emit({ status, feed: this.name, at: this.now(), ...extra });
  }
}

function chunked<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function toBuffer(data: unknown): Buffer | null {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

function describeError(event: unknown): string {
  if (event instanceof Error) return event.message;
  if (typeof event === 'object' && event !== null && 'message' in event) return String((event as { message: unknown }).message);
  return 'websocket error';
}
