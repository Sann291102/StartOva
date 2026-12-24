import { clampOffset, railY, stageLayout, ticks, yScale, type Box, type StageLayout, type StageSplit } from './layout';
import { rank, slotLabel, type Ranked, type StageSide, type StageStock } from './model';

/**
 * Draws the market stage on three stacked canvases, by how often each changes:
 *
 *  fan    closed-candle paths, axis, histogram. Redrawn when a candle closes,
 *         the window resizes, or during the replay (which only appends).
 *  live   the live end of every path, the rail, connectors, tick pulses and the
 *         highlight. Covers only the left of the stage, so a frame stays cheap
 *         on integrated graphics.
 *  panels tiles and cards. Each is redrawn only when what it shows changes.
 *
 * Nothing runs on a timer. A frame is requested only by new data, a pointer,
 * a rank change still easing into place, or the replay; a feed that stops
 * leaves the stage still.
 */
export interface StagePalette {
  bg: string;
  ink: string;
  muted: string;
  line: string;
  up: string;
  down: string;
  upFill: string;
  downFill: string;
  chart: string;
  key: string;
}

export const LIGHT: StagePalette = {
  bg: '#fbfcfc', ink: '#101715', muted: '#53615b', line: '#d3dbd7', up: '#067a52', down: '#c3203f',
  upFill: '#e0f3ea', downFill: '#fbe4e8', chart: '#ffffff', key: '#3a3fc4',
};
export const DARK: StagePalette = {
  bg: '#0b100e', ink: '#eef3f0', muted: '#a3b1ab', line: '#2b3632', up: '#35c98d', down: '#ff6b84',
  upFill: '#0f291f', downFill: '#2f1720', chart: '#0b100e', key: '#a3a7ff',
};

export interface StageStats {
  /** Main-thread milliseconds spent in each drawn frame, newest last. */
  work: number[];
  fanDraws: number;
  /** Single panels painted, not whole-layer redraws. */
  panelDraws: number;
  liveDraws: number;
}

const EASE_MS = 320;
const PULSE_MS = 700;
const REPLAY_MS = 3200;
const REVEAL_MS = 500;
/** A stock crossing zero changes one line's colour in the fan; that can wait this long. */
const FAN_RECOLOUR_MS = 2000;
const FONT = 'ui-sans-serif, system-ui, "Segoe UI", sans-serif';

type Panel = { stock: StageStock; side: StageSide; box: Box };

export class StageEngine {
  readonly stats: StageStats = { work: [], fanDraws: 0, panelDraws: 0, liveDraws: 0 };
  private ctx: Record<'fan' | 'panels' | 'live', CanvasRenderingContext2D>;
  private layout: StageLayout = stageLayout(1200, 600, 1, 1);
  private stocks: StageStock[] = [];
  private bySymbol = new Map<string, StageStock>();
  private ranked: Ranked = { bull: [], bear: [], flat: [] };
  /** The ranks the panels show: everyone, or only a filter's matches. The fan always keeps every stock. */
  private listed: Record<StageSide, StageStock[]> = { bull: [], bear: [] };
  private split: StageSplit = 'both';
  private y: (pct: number) => number = () => 0;
  private reach = { up: 1, down: 1 };
  private slots = 0;
  private rails = new Map<string, { from: number; to: number }>();
  private easeStart = 0;
  private pulses = new Map<string, number>();
  private offsets: Record<StageSide, number> = { bull: 0, bear: 0 };
  private hot: string | null = null;
  private dim: ReadonlySet<string> | null = null;
  private replayStart: number | null = null;
  private replayDrawn = 0;
  /** What each panel slot last painted, so an unchanged panel is left alone. */
  private painted: string[] = [];
  private paintedSet = '';
  private fanSides = '';
  private fanAt = 0;
  private histogram = '';
  private raf = 0;
  private dirty = { fan: true, panels: true, live: true };
  private dpr = 1;
  private closed = false;

  constructor(
    private canvases: Record<'fan' | 'panels' | 'live', HTMLCanvasElement>,
    private palette: StagePalette,
    private reducedMotion: boolean,
    /** A thin element behind the panels: the highlighted stock's line on to its own panel. */
    private route: HTMLElement,
  ) {
    const get = (c: HTMLCanvasElement) => {
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('Canvas is not available in this browser.');
      return ctx;
    };
    // A renderer that was stopped halfway through a replay leaves the panels faded out.
    canvases.panels.style.opacity = '1';
    this.ctx = { fan: get(canvases.fan), panels: get(canvases.panels), live: get(canvases.live) };
  }

  destroy(): void {
    this.closed = true;
    cancelAnimationFrame(this.raf);
  }

  setPalette(p: StagePalette): void {
    this.palette = p;
    this.painted = [];
    this.histogram = '';
    this.invalidate('fan', 'panels', 'live');
  }

  resize(w: number, h: number, dpr: number): void {
    if (w < 2 || h < 2) return;
    this.dpr = Math.min(2, Math.max(1, dpr));
    this.layout = stageLayout(w, h, this.ranked.bull.length, this.ranked.bear.length, this.split);
    for (const [name, c] of Object.entries(this.canvases)) {
      const width = name === 'live' ? this.layout.panelsX : w;
      c.style.width = `${width}px`;
      c.style.height = `${h}px`;
      c.width = Math.round(width * this.dpr);
      c.height = Math.round(h * this.dpr);
    }
    this.painted = [];
    this.histogram = '';
    this.rescale();
    this.rails.clear();
    this.placeRails(false);
    this.invalidate('fan', 'panels', 'live');
  }

  /** New quotes or candles. `ticked` are the symbols whose price actually changed. */
  setStocks(stocks: StageStock[], ticked: readonly string[] = []): void {
    const before = { zeroY: this.layout.fan.zeroY, slots: this.slots, up: this.reach.up, down: this.reach.down };
    const pathsChanged = stocks.length !== this.stocks.length || stocks.some((s) => this.bySymbol.get(s.symbol)?.path !== s.path);
    this.stocks = stocks;
    this.bySymbol = new Map(stocks.map((s) => [s.symbol, s]));
    this.ranked = rank(stocks);
    this.slots = stocks.reduce((m, s) => Math.max(m, s.path?.length ?? 0), 0);
    this.relist();
    this.rescale();
    this.placeRails(true);
    const now = performance.now();
    if (!this.reducedMotion) for (const s of ticked) this.pulses.set(s, now);
    this.invalidate('panels', 'live');
    const moved =
      Math.abs(before.zeroY - this.layout.fan.zeroY) > 0.01 || before.up !== this.reach.up || before.down !== this.reach.down || before.slots !== this.slots;
    const recolour = now - this.fanAt > FAN_RECOLOUR_MS && this.sides() !== this.fanSides;
    if (pathsChanged || moved || recolour) this.invalidate('fan');
    else if (ticked.length && this.replayStart === null) this.drawHistogram(null);
  }

  /** Apply the filter to the ranks, and give a side left alone the whole height. */
  private relist(): void {
    const keep = (list: StageStock[]) => (this.dim ? list.filter((s) => this.dim!.has(s.symbol)) : list);
    this.listed = { bull: keep(this.ranked.bull), bear: keep(this.ranked.bear) };
    const { bull, bear } = this.listed;
    const split: StageSplit = !this.dim || !bull.length === !bear.length ? 'both' : bull.length ? 'bull' : 'bear';
    if (split !== this.split) this.painted = [];
    this.split = split;
    this.layout = stageLayout(this.layout.w, this.layout.h, this.ranked.bull.length, this.ranked.bear.length, split);
  }

  private sides(): string {
    return this.ranked.bull.map((s) => s.symbol).sort().join();
  }

  setHot(symbol: string | null): void {
    if (this.hot === symbol) return;
    this.hot = symbol;
    this.invalidate('panels', 'live');
  }

  /**
   * A search or filter: its stocks stay bright in the fan and are the ones the
   * panels show. Null for all. `fresh` starts each side from its strongest again.
   */
  setMatches(matches: ReadonlySet<string> | null, fresh = false): void {
    this.dim = matches;
    if (fresh) this.offsets = { bull: 0, bear: 0 };
    this.relist();
    this.invalidate('panels', 'live');
  }

  /** Move one side's window through its ranks; false when it is already at that end. */
  scroll(side: StageSide, by: number): boolean {
    const next = clampOffset(clampOffset(this.offsets[side], this.listed[side].length, this.layout.slots[side].length) + by, this.listed[side].length, this.layout.slots[side].length);
    if (next === this.offsets[side]) return false;
    this.offsets[side] = next;
    this.invalidate('panels', 'live');
    return true;
  }

  /** Bring a stock's rank into its side's window. */
  reveal(symbol: string): void {
    for (const side of ['bull', 'bear'] as const) {
      const i = this.listed[side].findIndex((s) => s.symbol === symbol);
      const n = this.layout.slots[side].length;
      if (i >= 0 && (i < this.offsets[side] || i >= this.offsets[side] + n)) this.scroll(side, i - this.offsets[side] - Math.floor(n / 2));
    }
  }

  /** The stocks shown as large cards: the only ones whose candles are needed. */
  cards(): string[] {
    return this.panels().filter((p) => p.box.kind === 'card').map((p) => p.stock.symbol);
  }

  window(side: StageSide): { from: number; to: number; of: number } {
    const of = this.listed[side].length;
    const from = clampOffset(this.offsets[side], of, this.layout.slots[side].length);
    return { from: of ? from + 1 : 0, to: Math.min(of, from + this.layout.slots[side].length), of };
  }

  /** Redraw the session from its first closed candle to its last. Real candles only: nothing to replay without them. */
  replay(): boolean {
    if (this.slots === 0 || this.reducedMotion) return false;
    this.replayStart = performance.now();
    this.replayDrawn = 0;
    this.hot = null;
    this.fade(0, 0);
    this.invalidate('fan', 'panels', 'live');
    return true;
  }

  get replaying(): boolean {
    return this.replayStart !== null;
  }

  /** The stock under a point: a panel first, then the nearest path within reach. */
  pick(px: number, py: number): string | null {
    if (this.replaying) return null;
    for (const p of this.panels()) if (px >= p.box.x && px <= p.box.x + p.box.w && py >= p.box.y && py <= p.box.y + p.box.h) return p.stock.symbol;
    const { fan, rail } = this.layout;
    let best: string | null = null;
    let d = 10;
    const consider = (symbol: string, y: number) => {
      if (Math.abs(y - py) < d) {
        d = Math.abs(y - py);
        best = symbol;
      }
    };
    if (px >= fan.x0 && px <= fan.x1 && this.slots > 0) {
      const i = Math.max(0, Math.round(((px - fan.x0) / (fan.x1 - fan.x0)) * this.slots) - 1);
      for (const s of this.stocks) {
        const v = s.path?.[i];
        if (v !== null && v !== undefined) consider(s.symbol, this.y(v));
      }
    } else if (px > fan.x1 && px <= rail.x + 24) {
      for (const [symbol, r] of Array.from(this.rails)) consider(symbol, r.to);
    }
    return best;
  }

  sideAt(y: number): StageSide {
    if (this.split !== 'both') return this.split;
    return y < this.layout.midY! ? 'bull' : 'bear';
  }

  // ---------------------------------------------------------------- internals

  /** The panels' fade is the compositor's work, not a redraw per frame. */
  private fade(to: number, ms: number): void {
    const st = this.canvases.panels.style;
    st.transition = `opacity ${ms}ms ease-out`;
    st.opacity = String(to);
  }

  private rescale(): void {
    let up = 0;
    let down = 0;
    for (const s of this.stocks) {
      up = Math.max(up, s.pct);
      down = Math.max(down, -s.pct);
      for (const v of s.path ?? []) {
        if (v === null) continue;
        if (v > up) up = v;
        else if (-v > down) down = -v;
      }
    }
    // Rounded up to a half percent, so a tick at the edge does not rescale the whole fan.
    this.reach = { up: Math.ceil(up * 2) / 2, down: Math.ceil(down * 2) / 2 };
    this.y = yScale(this.layout, this.reach.up, this.reach.down);
  }

  private placeRails(ease: boolean): void {
    const now = performance.now();
    const k = this.easeAt(now);
    const { fan } = this.layout;
    let changed = false;
    const put = (list: StageStock[], from: number, to: number, reverse: boolean) =>
      list.forEach((s, i) => {
        const target = railY(from, to, reverse ? list.length - 1 - i : i, list.length);
        const old = this.rails.get(s.symbol);
        const at = old ? old.from + (old.to - old.from) * k : target;
        if (old && Math.abs(old.to - target) > 0.5) changed = true;
        this.rails.set(s.symbol, { from: ease && !this.reducedMotion ? at : target, to: target });
      });
    put(this.ranked.bull, fan.top, fan.zeroY, false);
    put(this.ranked.bear, fan.zeroY, fan.bottom, true);
    for (const s of this.ranked.flat) this.rails.set(s.symbol, { from: fan.zeroY, to: fan.zeroY });
    for (const symbol of Array.from(this.rails.keys())) if (!this.bySymbol.has(symbol)) this.rails.delete(symbol);
    this.easeStart = ease && changed && !this.reducedMotion ? now : this.easeStart && k < 1 ? now : -Infinity;
  }

  private easeAt(now: number): number {
    const t = Math.min(1, Math.max(0, (now - this.easeStart) / EASE_MS));
    return 1 - (1 - t) ** 3;
  }

  private rail(symbol: string, k: number): number {
    const r = this.rails.get(symbol);
    return r ? r.from + (r.to - r.from) * k : this.layout.fan.zeroY;
  }

  private panels(): Panel[] {
    const out: Panel[] = [];
    for (const side of ['bull', 'bear'] as const) {
      const list = this.listed[side];
      const slots = this.layout.slots[side];
      const from = clampOffset(this.offsets[side], list.length, slots.length);
      slots.forEach((box, i) => {
        const stock = list[from + i];
        if (stock) out.push({ stock, side, box });
      });
    }
    return out;
  }

  private invalidate(...layers: Array<'fan' | 'panels' | 'live'>): void {
    for (const l of layers) this.dirty[l] = true;
    if (!this.raf && !this.closed) this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number): void => {
    this.raf = 0;
    const t0 = performance.now();
    if (this.replayStart !== null) {
      const p = Math.min(1, Math.max(0, (now - this.replayStart) / REPLAY_MS));
      const upTo = Math.max(1, Math.floor(p * this.slots));
      if (this.dirty.fan) {
        this.drawFanFrame();
        // The frame wiped what was drawn so far, so the paths start again from the previous close.
        this.replayDrawn = 0;
        this.dirty.fan = false;
      }
      if (upTo > this.replayDrawn) {
        this.drawPaths(this.replayDrawn, upTo);
        this.drawHistogram(upTo - 1);
        this.replayDrawn = upTo;
      }
      this.drawReplayHead(upTo);
      if (p >= 1) {
        this.replayStart = null;
        this.fade(1, REVEAL_MS);
        this.drawHistogram(null);
        this.dirty.panels = true;
        this.dirty.live = true;
      }
    } else {
      if (this.dirty.fan) {
        this.drawFanFrame();
        this.drawPaths(0, this.slots);
        this.drawHistogram(null);
      }
      const k = this.easeAt(now);
      if (this.dirty.panels) this.drawPanels();
      if (this.dirty.live || k < 1 || this.pulses.size > 0) this.drawLive(k, now);
      this.dirty = { fan: false, panels: false, live: false };
    }
    this.stats.work.push(performance.now() - t0);
    if (this.stats.work.length > 2000) this.stats.work.shift();
    const more = this.replayStart !== null || this.pulses.size > 0 || this.easeAt(now) < 1;
    if ((more || this.dirty.fan || this.dirty.panels || this.dirty.live) && !this.raf && !this.closed) this.raf = requestAnimationFrame(this.frame);
  };

  private clear(layer: 'fan' | 'panels' | 'live'): CanvasRenderingContext2D {
    const c = this.ctx[layer];
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.globalAlpha = 1;
    c.clearRect(0, 0, this.layout.w, this.layout.h);
    c.textBaseline = 'alphabetic';
    return c;
  }

  private text(c: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color: string, opts: { weight?: number; align?: CanvasTextAlign; max?: number } = {}): void {
    c.font = `${opts.weight ?? 500} ${size}px ${FONT}`;
    c.fillStyle = color;
    c.textAlign = opts.align ?? 'left';
    let out = s;
    if (opts.max !== undefined && c.measureText(out).width > opts.max) {
      while (out.length > 2 && c.measureText(`${out}…`).width > opts.max) out = out.slice(0, -1);
      out = `${out}…`;
    }
    c.fillText(out, x, y);
  }

  private slotX(slot: number): number {
    // Slot 0's close sits one step in from the previous close.
    const { x0, x1 } = this.layout.fan;
    return x0 + ((x1 - x0) * (slot + 1)) / Math.max(1, this.slots);
  }

  private drawFanFrame(): void {
    this.stats.fanDraws++;
    this.fanSides = this.sides();
    this.fanAt = performance.now();
    this.histogram = '';
    const c = this.clear('fan');
    const p = this.palette;
    const { fan, rail } = this.layout;
    c.fillStyle = p.bg;
    c.fillRect(0, 0, this.layout.w, this.layout.h);
    c.globalAlpha = 0.6;
    c.fillStyle = p.upFill;
    c.fillRect(fan.x0, fan.top, rail.x - fan.x0, fan.zeroY - fan.top);
    c.fillStyle = p.downFill;
    c.fillRect(fan.x0, fan.zeroY, rail.x - fan.x0, fan.bottom - fan.zeroY);
    c.globalAlpha = 1;
    for (const sign of [1, -1] as const) {
      for (const v of ticks(sign > 0 ? this.reach.up : this.reach.down)) {
        const y = this.y(sign * v);
        if (Math.abs(y - fan.zeroY) < 14) continue;
        c.fillStyle = p.line;
        c.fillRect(fan.x0, y, rail.x - fan.x0, 1);
        this.text(c, `${sign > 0 ? '+' : '−'}${v}%`, fan.x0 - 5, y + 4, 11, p.muted, { align: 'right' });
      }
    }
    this.text(c, '0%', fan.x0 - 5, fan.zeroY + 4, 11, p.ink, { align: 'right', weight: 700 });
    for (let s = 8; s < this.slots; s += 12) this.text(c, slotLabel(s), this.slotX(s), fan.bottom + 16, 11, p.muted, { align: 'center' });
    c.fillStyle = p.ink;
    c.fillRect(fan.x0, fan.zeroY - 0.75, rail.x - fan.x0, 1.5);
  }

  /** Closed-candle segments from slot `a` up to `b`. Batched per side, so 211 paths cost a handful of strokes. */
  private drawPaths(a: number, b: number): void {
    const c = this.ctx.fan;
    c.lineWidth = 1;
    c.lineJoin = 'round';
    c.globalAlpha = 0.5;
    const zero = this.layout.fan.zeroY;
    for (const [list, color] of [[this.ranked.bull, this.palette.up], [this.ranked.bear, this.palette.down], [this.ranked.flat, this.palette.muted]] as const) {
      c.strokeStyle = color;
      // Overlapping strands should build up, so strokes are flushed every few stocks, not once per side.
      for (let i = 0; i < list.length; i += 6) {
        c.beginPath();
        for (const s of list.slice(i, i + 6)) this.trace(c, s, a, b, zero);
        c.stroke();
      }
    }
    c.globalAlpha = 1;
  }

  private trace(c: CanvasRenderingContext2D, s: StageStock, a: number, b: number, zero: number): void {
    const path = s.path;
    if (!path) return;
    let pen = false;
    if (a === 0) {
      c.moveTo(this.layout.fan.x0, zero);
      pen = true;
    } else {
      const v = path[a - 1];
      if (v !== null && v !== undefined) {
        c.moveTo(this.slotX(a - 1), this.y(v));
        pen = true;
      }
    }
    for (let i = a; i < Math.min(b, path.length); i++) {
      const v = path[i];
      if (v === null) {
        pen = false;
        continue;
      }
      if (pen) c.lineTo(this.slotX(i), this.y(v));
      else c.moveTo(this.slotX(i), this.y(v));
      pen = true;
    }
  }

  /** Stocks per half percent: live percentages, or the closes of one slot during the replay. */
  private drawHistogram(slot: number | null): void {
    const c = this.ctx.fan;
    const p = this.palette;
    const { hist, fan, rail } = this.layout;
    // Wide enough for the largest move; past ±20% the end band also holds everything beyond it.
    const n = 2 * Math.min(40, Math.max(12, Math.ceil(Math.max(this.reach.up, this.reach.down) * 2)));
    const counts = new Array<number>(n).fill(0);
    let up = 0;
    let down = 0;
    let flat = 0;
    for (const s of this.stocks) {
      const v = slot === null ? s.pct : s.path?.[slot];
      if (v === null || v === undefined) continue;
      if (v > 0) up++;
      else if (v < 0) down++;
      else {
        // Neither risen nor fallen, so in no coloured band.
        flat++;
        continue;
      }
      counts[Math.max(0, Math.min(n - 1, Math.floor(v * 2) + n / 2))]++;
    }
    const key = [...counts, up, down, flat].join();
    if (key === this.histogram) return;
    this.histogram = key;
    c.globalAlpha = 1;
    c.fillStyle = p.bg;
    c.fillRect(0, 0, this.layout.panelsX, fan.top - 1);
    const most = Math.max(1, ...counts);
    const bw = hist.w / n;
    this.text(c, 'Stocks by % move, 0.5% bands', hist.x, 20, 12, p.muted);
    counts.forEach((k, i) => {
      c.fillStyle = i >= n / 2 ? p.up : p.down;
      const h = (k / most) * hist.h;
      c.fillRect(hist.x + i * bw, hist.y + hist.h - h, bw - Math.min(1.5, bw * 0.2), h);
    });
    const x = rail.x - 92;
    this.text(c, String(up), x, 56, 28, p.up, { weight: 700, align: 'right' });
    this.text(c, 'up', x, 74, 12, p.muted, { align: 'right' });
    this.text(c, String(down), x + 70, 56, 28, p.down, { weight: 700, align: 'right' });
    this.text(c, 'down', x + 70, 74, 12, p.muted, { align: 'right' });
    if (flat) this.text(c, `${flat} unchanged`, x + 70, 20, 12, p.muted, { align: 'right' });
  }

  private drawReplayHead(upTo: number): void {
    this.route.style.display = 'none';
    const c = this.clear('live');
    const { fan } = this.layout;
    const x = this.slotX(upTo - 1);
    c.fillStyle = this.palette.ink;
    c.fillRect(x, fan.top, 1.5, fan.bottom - fan.top);
    this.text(c, `Replay ${slotLabel(upTo - 1)}`, Math.max(fan.x0 + 90, x - 6), fan.top + 16, 13, this.palette.ink, { weight: 700, align: 'right' });
  }

  /** Repaint only the slots whose content changed since they were last painted. */
  private drawPanels(): void {
    const p = this.palette;
    const shown = new Map(this.panels().map((q) => [q.box, q]));
    const boxes = [...this.layout.slots.bull, ...this.layout.slots.bear];
    let c = this.ctx.panels;
    const filled = boxes.map((b) => (shown.has(b) ? 1 : 0)).join('');
    if (this.painted.length !== boxes.length || this.paintedSet !== filled) {
      this.paintedSet = filled;
      c = this.clear('panels');
      this.painted = new Array<string>(boxes.length).fill('-');
      if (this.layout.midY !== null) {
        c.fillStyle = p.ink;
        c.fillRect(this.layout.panelsX, this.layout.midY - 0.75, this.layout.w - 10 - this.layout.panelsX, 1.5);
      }
      // Connectors run on behind the tiles to their own panel; a tile painted later covers its part of the line.
      c.globalAlpha = 0.5;
      shown.forEach(({ box, side }) => {
        c.fillStyle = side === 'bull' ? p.up : p.down;
        if (box.x > this.layout.panelsX + 1) c.fillRect(this.layout.panelsX, box.y + box.h / 2 - 0.5, box.x - this.layout.panelsX, 1);
      });
      c.globalAlpha = 1;
    }
    boxes.forEach((box, i) => {
      const q = shown.get(box);
      const s = q?.stock;
      const lit = !this.dim || !s || this.dim.has(s.symbol);
      const key = s ? [s.symbol, s.ltp, s.high, s.low, s.bars?.length ?? -1, s.bars?.[s.bars.length - 1]?.t, !!s.profile, s.path?.length ?? 0, s.state, s.checks?.held, s.symbol === this.hot, lit].join('|') : '-';
      if (key === this.painted[i]) return;
      this.painted[i] = key;
      this.stats.panelDraws++;
      c.globalAlpha = 1;
      // One pixel wider than the box: panel edges fall between pixels and would leave a trace.
      c.clearRect(box.x - 1, box.y - 1, box.w + 2, box.h + 2);
      if (!q) return;
      c.globalAlpha = lit ? 1 : 0.35;
      if (box.kind === 'tile') this.drawTile(c, q);
      else this.drawCard(c, q);
    });
    c.globalAlpha = 1;
  }

  private frameOf(c: CanvasRenderingContext2D, { stock, side, box }: Panel): string {
    const p = this.palette;
    const color = side === 'bull' ? p.up : p.down;
    c.fillStyle = side === 'bull' ? p.upFill : p.downFill;
    c.fillRect(box.x, box.y, box.w, box.h);
    if (stock.symbol === this.hot) {
      c.strokeStyle = p.key;
      c.lineWidth = 2;
      c.strokeRect(box.x + 1, box.y + 1, box.w - 2, box.h - 2);
    }
    return color;
  }

  private pct(v: number): string {
    return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`;
  }

  private drawTile(c: CanvasRenderingContext2D, panel: Panel): void {
    const p = this.palette;
    const { stock, box } = panel;
    const color = this.frameOf(c, panel);
    this.text(c, this.pct(stock.pct), box.x + box.w - 5, box.y + 14, 12, color, { weight: 600, align: 'right' });
    const room = box.w - 15 - c.measureText(this.pct(stock.pct)).width;
    c.font = `700 12px ${FONT}`;
    // A long symbol is set a little smaller before it is ever cut.
    const size = Math.max(10, Math.min(12, (12 * room) / c.measureText(stock.symbol).width));
    this.text(c, stock.symbol, box.x + 6, box.y + 14, size, p.ink, { weight: 700, max: room });
    const top = box.y + 20;
    const h = box.h - 25;
    if (h < 8) return;
    const prof = stock.profile;
    if (!prof) {
      this.text(c, 'No volume history', box.x + 6, top + Math.min(h, 14), 11, p.muted, { max: box.w - 12 });
      return;
    }
    const n = prof.rising.length;
    const bh = h / n;
    const full = box.w - 12;
    for (let i = 0; i < n; i++) {
      const y = top + h - (i + 1) * bh;
      const r = (prof.rising[i] / prof.max) * full;
      const f = (prof.falling[i] / prof.max) * full;
      c.fillStyle = p.up;
      c.fillRect(box.x + 6, y, r, Math.max(1, bh - 0.75));
      c.fillStyle = p.down;
      c.fillRect(box.x + 6 + r, y, f, Math.max(1, bh - 0.75));
    }
  }

  private drawCard(c: CanvasRenderingContext2D, panel: Panel): void {
    const p = this.palette;
    const { stock, side, box } = panel;
    const color = this.frameOf(c, panel);
    const x = box.x + 10;
    const left = Math.min(168, box.w * 0.32);
    this.text(c, stock.symbol, x, box.y + 21, 17, p.ink, { weight: 700, max: left - 14 });
    this.text(c, this.pct(stock.pct), x, box.y + 48, 24, color, { weight: 700 });
    const moveW = c.measureText(this.pct(stock.pct)).width;
    this.text(c, `₹${stock.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, x, box.y + 66, 13, p.ink);
    if (box.h > 100) this.text(c, side === 'bull' ? 'Bullish Strength' : 'Bearish Strength', x, box.y + 84, 12, color, { weight: 600 });
    if (box.h > 122 && stock.state) this.text(c, stock.state, x, box.y + 101, 12, p.muted, { max: left - 14 });
    if (stock.checks && left - 36 > moveW + 10) {
      const cx = box.x + left - 18;
      const cy = box.y + 42;
      c.lineWidth = 3;
      c.strokeStyle = p.line;
      c.beginPath();
      c.arc(cx, cy, 15, 0, Math.PI * 2);
      c.stroke();
      c.strokeStyle = color;
      c.beginPath();
      c.arc(cx, cy, 15, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * stock.checks.held) / stock.checks.of);
      c.stroke();
      this.text(c, `${stock.checks.held}/${stock.checks.of}`, cx, cy + 4, 11, p.ink, { weight: 700, align: 'center' });
      this.text(c, 'checks', cx, cy + 28, 10, p.muted, { align: 'center' });
    }
    const gx = box.x + left;
    const gw = box.w - left - 10;
    const facts = box.h > 84 ? 34 : 0;
    this.drawCandles(c, stock, gx, box.y + 8, gw, box.h - 16 - facts);
    // The assistant's button floats over the stage's bottom right corner; prices stay clear of it.
    const corner = box.x + box.w > this.layout.w - 60 && box.y + box.h > this.layout.h - 40 ? 60 : 0;
    if (facts) this.drawRange(c, stock, gx, box.y + box.h - 34, gw - corner, color);
  }

  private drawCandles(c: CanvasRenderingContext2D, stock: StageStock, x: number, y: number, w: number, h: number): void {
    const p = this.palette;
    c.fillStyle = p.chart;
    c.fillRect(x, y, w, h);
    const bars = stock.bars;
    if (!bars || bars.length === 0) {
      this.text(c, stock.path && !bars ? 'Loading candles' : 'No candle history', x + 8, y + 18, 12, p.muted);
      return;
    }
    const lo = Math.min(stock.previousClose, ...bars.map((b) => b.l));
    const hi = Math.max(stock.previousClose, ...bars.map((b) => b.h));
    const span = hi - lo || 1;
    const Y = (v: number) => y + 5 + ((hi - v) / span) * (h - 10);
    const step = (w - 8) / Math.max(bars.length, 20);
    c.fillStyle = p.line;
    c.fillRect(x, Y(stock.previousClose), w, 1);
    bars.forEach((b, i) => {
      c.fillStyle = b.c >= b.o ? p.up : p.down;
      const bx = x + 4 + i * step;
      c.fillRect(bx + step / 2 - 0.5, Y(b.h), 1, Math.max(1, Y(b.l) - Y(b.h)));
      c.fillRect(bx + 0.5, Math.min(Y(b.o), Y(b.c)), Math.max(1, step - 1), Math.max(1, Math.abs(Y(b.o) - Y(b.c))));
    });
  }

  /** Exchange facts in the slot the reference used for levels: day low, open, previous close, last, day high. */
  private drawRange(c: CanvasRenderingContext2D, s: StageStock, x: number, y: number, w: number, color: string): void {
    const p = this.palette;
    if (s.low === null || s.high === null || s.high <= s.low) {
      this.text(c, 'Day range not reported', x, y + 14, 11, p.muted);
      return;
    }
    const low = s.low;
    const high = s.high;
    const at = (v: number) => x + Math.min(1, Math.max(0, (v - low) / (high - low))) * w;
    const money = (v: number) => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    c.fillStyle = p.line;
    c.fillRect(x, y + 4, w, 4);
    c.fillStyle = color;
    const from = at(s.previousClose);
    c.fillRect(Math.min(from, at(s.ltp)), y + 4, Math.abs(at(s.ltp) - from), 4);
    c.fillStyle = p.ink;
    c.fillRect(at(s.ltp) - 1, y, 2, 12);
    // Whole numbers or nothing: facts are left out on a narrow card, never cut short.
    let parts = [`Low ${money(low)}`, s.open === null ? '' : `Open ${money(s.open)}`, `Prev close ${money(s.previousClose)}`, `High ${money(high)}`].filter(Boolean);
    c.font = `500 11px ${FONT}`;
    const fits = () => parts.every((t) => c.measureText(t).width <= w / parts.length - 4);
    if (!fits()) parts = parts.filter((t) => !t.startsWith('Open'));
    if (!fits()) parts = parts.filter((t) => !t.startsWith('Prev'));
    parts.forEach((t, i) => {
      const last = i === parts.length - 1;
      this.text(c, t, last ? x + w : x + (i * w) / parts.length, y + 26, 11, p.muted, { align: last ? 'right' : 'left' });
    });
  }

  private drawLive(k: number, now: number): void {
    this.stats.liveDraws++;
    const c = this.clear('live');
    const p = this.palette;
    const { fan, rail, panelsX, midY } = this.layout;
    const quiet = this.hot !== null || this.dim !== null;
    if (quiet) {
      c.globalAlpha = 0.72;
      c.fillStyle = p.bg;
      c.fillRect(fan.x0, fan.top, fan.tipX - fan.x0 - 4, fan.bottom - fan.top);
      c.globalAlpha = 1;
    }
    const live = (s: StageStock) => {
      const last = s.path?.[s.path.length - 1];
      const tip = this.y(s.pct);
      // During a scan some stocks are one candle behind the rest; their line still runs on to the live price.
      if (last !== null && last !== undefined && this.slots - s.path!.length <= 1) {
        c.moveTo(this.slotX(s.path!.length - 1), this.y(last));
        c.lineTo(fan.tipX, tip);
      } else c.moveTo(fan.tipX - 5, tip);
      c.lineTo(fan.tipX, tip);
      c.lineTo(rail.x, this.rail(s.symbol, k));
    };
    const sides = [[this.ranked.bull, p.up], [this.ranked.bear, p.down], [this.ranked.flat, p.muted]] as const;
    c.lineWidth = 1;
    for (const [list, color] of sides) {
      c.strokeStyle = color;
      c.globalAlpha = quiet ? 0.12 : 0.5;
      c.beginPath();
      for (const s of list) live(s);
      c.stroke();
    }
    c.globalAlpha = 1;
    c.fillStyle = p.up;
    c.fillRect(rail.x, fan.top, rail.w, fan.zeroY - fan.top);
    c.fillStyle = p.down;
    c.fillRect(rail.x, fan.zeroY, rail.w, fan.bottom - fan.zeroY);

    // Connectors: each stock's rail position to the row its panel sits in.
    const reach = panelsX - rail.x;
    const link = (from: number, to: number) => {
      c.moveTo(rail.x + rail.w, from);
      c.bezierCurveTo(rail.x + reach * 0.6, from, rail.x + reach * 0.5, to, panelsX, to);
    };
    const shown = this.panels();
    for (const side of ['bull', 'bear'] as const) {
      c.strokeStyle = side === 'bull' ? p.up : p.down;
      c.globalAlpha = quiet ? 0.12 : 0.5;
      c.beginPath();
      for (const q of shown) if (q.side === side) link(this.rail(q.stock.symbol, k), q.box.y + q.box.h / 2);
      c.stroke();
    }
    c.globalAlpha = 1;
    if (midY !== null) {
      c.strokeStyle = p.ink;
      c.lineWidth = 1.5;
      c.beginPath();
      link(fan.zeroY, midY);
      c.stroke();
    }

    const at = this.hot ? shown.find((q) => q.stock.symbol === this.hot) : undefined;
    const r = this.route.style;
    r.display = at && at.box.x > panelsX + 1 ? 'block' : 'none';
    if (at) {
      r.left = `${panelsX}px`;
      r.top = `${at.box.y + at.box.h / 2 - 1.25}px`;
      r.width = `${at.box.x - panelsX}px`;
      r.background = at.side === 'bull' ? p.up : p.down;
    }

    const strong = this.hot ? [this.hot] : this.dim ? Array.from(this.dim) : [];
    for (const symbol of strong) {
      const s = this.bySymbol.get(symbol);
      if (!s) continue;
      c.strokeStyle = s.pct > 0 ? p.up : s.pct < 0 ? p.down : p.muted;
      c.lineWidth = this.hot ? 2.5 : 1.25;
      c.beginPath();
      this.trace(c, s, 0, this.slots, fan.zeroY);
      live(s);
      const q = shown.find((n) => n.stock === s);
      if (q) link(this.rail(symbol, k), q.box.y + q.box.h / 2);
      c.stroke();
    }

    // One pulse per real price change, along that stock's own line to the rail.
    for (const [symbol, at] of Array.from(this.pulses)) {
      const t = (now - at) / PULSE_MS;
      const s = this.bySymbol.get(symbol);
      if (t >= 1 || !s) {
        this.pulses.delete(symbol);
        continue;
      }
      const f = Math.max(0, t);
      const y0 = this.y(s.pct);
      c.globalAlpha = 1 - f;
      c.fillStyle = s.pct >= 0 ? p.up : p.down;
      c.beginPath();
      c.arc(fan.tipX + (rail.x - fan.tipX) * f, y0 + (this.rail(symbol, k) - y0) * f, 2.4, 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;

    const hot = this.hot ? this.bySymbol.get(this.hot) : null;
    if (hot) {
      const label = `${hot.symbol}  ${this.pct(hot.pct)}`;
      c.font = `700 13px ${FONT}`;
      const tw = c.measureText(label).width + 16;
      const y = Math.min(fan.bottom - 14, Math.max(fan.top + 14, this.y(hot.pct)));
      c.fillStyle = p.ink;
      c.fillRect(fan.tipX - tw - 8, y - 12, tw, 24);
      this.text(c, label, fan.tipX - tw, y + 4.5, 13, p.bg, { weight: 700 });
    }
  }
}
