import { registerRendererLayer, type RendererLayerArgs } from '@luxalgo/vela/plugin';
import type { ChartBox, ChartMarker, ChartSegment } from '@/lib/intelligenceChart';

/**
 * Admin Intelligence chart Vela renderer layer (owner/admins only).
 *
 * Paints:
 *  - Order-block & FVG boxes (under segments, faded+dashed when broken/filled)
 *  - Per-IST-session VWAP runs (never bridged across session midnight)
 *  - Structure break (BOS) & paper-trade entry/stop/target segments
 *  - Retest, sweep, and paper-trade entry/exit markers
 *  - Collision-dropped price labels (newest first)
 *
 * Follows the active Vela theme background for label plates (fixes the legacy
 * hardcoded `#0b0e11` palette).
 */

export const ADMIN_STRUCTURE_LAYER_ID = 'startova-admin-structure';

export interface AdminStructurePayload {
  vwap: Array<Array<{ time: number; value: number }>>;
  boxes: ChartBox[];
  segments: ChartSegment[];
  markers: ChartMarker[];
  vwapColor: string;
  showLabels: boolean;
}

let registered = false;

function paintAdminStructure(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, args: RendererLayerArgs): void {
  const payload = args.data as AdminStructurePayload | undefined;
  const dpr = args.coords.dpr || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const width = args.coords.width || canvas.clientWidth || canvas.width / dpr;
  const height = args.coords.height || canvas.clientHeight || canvas.height / dpr;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!payload || width <= 0 || height <= 0) return;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(0, args.bounds.top, width, args.bounds.height);
  ctx.clip();

  const barW = Math.max(2, args.coords.pxPerBar?.() ?? 6);
  const toX = (sec: number) => {
    const x = args.coords.timeToX(sec * 1000);
    return Number.isFinite(x) ? x : null;
  };
  const toY = (price: number) => {
    const y = args.coords.priceToY(price, args.scale, args.bounds);
    return Number.isFinite(y) ? y : null;
  };

  const labels: Array<{ x: number; y: number; text: string; color: string }> = [];

  // 1. Zones & FVG boxes.
  for (const b of payload.boxes) {
    const x1 = toX(b.t1);
    const x2 = toX(b.t2);
    const y1 = toY(b.top);
    const y2 = toY(b.bottom);
    if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
    const w = Math.max(x2 - x1, barW);
    const y = Math.min(y1, y2);
    const h = Math.max(1, Math.abs(y2 - y1));
    ctx.globalAlpha = b.faded ? 0.08 : 0.16;
    ctx.fillStyle = b.color;
    ctx.fillRect(x1, y, w, h);
    ctx.globalAlpha = b.faded ? 0.35 : 0.72;
    ctx.strokeStyle = b.color;
    ctx.lineWidth = 1;
    ctx.setLineDash(b.faded ? [4, 3] : []);
    ctx.strokeRect(x1, y, w, h);
    ctx.setLineDash([]);
    labels.push({ x: x1, y: y - 8, text: b.label, color: b.color });
  }

  // 2. Per-IST-session VWAP runs (never connected across days).
  if (payload.vwap.length > 0) {
    ctx.globalAlpha = 0.95;
    ctx.strokeStyle = payload.vwapColor;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    for (const run of payload.vwap) {
      let started = false;
      ctx.beginPath();
      for (const p of run) {
        const x = toX(p.time);
        const y = toY(p.value);
        if (x === null || y === null) continue;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (started) ctx.stroke();
    }
    const lastRun = payload.vwap[payload.vwap.length - 1];
    const lastPt = lastRun?.[lastRun.length - 1];
    if (lastPt) {
      const lx = toX(lastPt.time);
      const ly = toY(lastPt.value);
      if (lx !== null && ly !== null) {
        labels.push({ x: Math.min(lx + 4, width - 48), y: ly, text: 'VWAP', color: payload.vwapColor });
      }
    }
  }

  // 3. BOS & paper-trade segments.
  for (const s of payload.segments) {
    const x1 = toX(s.t1);
    const x2 = toX(s.t2);
    const y = toY(s.price);
    if (x1 === null || x2 === null || y === null) continue;
    ctx.globalAlpha = 1;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash(s.dashed ? [5, 4] : []);
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(Math.max(x2, x1 + barW), y);
    ctx.stroke();
    ctx.setLineDash([]);
    labels.push({ x: x1, y: y - 8, text: s.label, color: s.color });
  }

  // 4. Retest / sweep / trade markers on the price pane.
  ctx.font = `600 10px ${args.theme.fontFamily || 'ui-sans-serif, system-ui, sans-serif'}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const m of payload.markers) {
    const x = toX(m.time);
    if (x === null || x < -10 || x > width + 10) continue;
    const y = m.position === 'belowBar' ? args.bounds.top + args.bounds.height - 18 : args.bounds.top + 18;
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = m.color;
    ctx.beginPath();
    if (m.shape === 'square') {
      ctx.fillRect(x - 4, y - 4, 8, 8);
    } else if (m.shape === 'arrowUp') {
      ctx.moveTo(x, y - 5);
      ctx.lineTo(x + 5, y + 4);
      ctx.lineTo(x - 5, y + 4);
      ctx.closePath();
      ctx.fill();
    } else if (m.shape === 'arrowDown') {
      ctx.moveTo(x, y + 5);
      ctx.lineTo(x + 5, y - 4);
      ctx.lineTo(x - 5, y - 4);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 5. Collision-dropped price labels (newest first).
  if (payload.showLabels) {
    ctx.font = `600 11px ${args.theme.fontFamily || 'ui-sans-serif, system-ui, sans-serif'}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const drawn: Array<{ x: number; y: number; w: number }> = [];
    const plateBg = args.theme.background || '#0b0e11';
    for (const l of [...labels].reverse()) {
      const tw = ctx.measureText(l.text).width;
      const boxW = tw + 8;
      const lx = Math.max(2, Math.min(l.x, width - boxW - 2));
      const ly = Math.max(args.bounds.top + 8, Math.min(l.y, args.bounds.top + args.bounds.height - 8));
      if (drawn.some((d) => lx < d.x + d.w && d.x < lx + boxW && Math.abs(ly - d.y) < 14)) continue;
      drawn.push({ x: lx, y: ly, w: boxW });
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = plateBg;
      ctx.fillRect(lx, ly - 7, boxW, 14);
      ctx.strokeStyle = l.color;
      ctx.lineWidth = 0.75;
      ctx.strokeRect(lx, ly - 7, boxW, 14);
      ctx.globalAlpha = 1;
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, lx + 4, ly);
    }
  }

  ctx.restore();
}

export function ensureAdminStructureLayer(): void {
  if (registered) return;
  registered = true;
  registerRendererLayer({
    id: ADMIN_STRUCTURE_LAYER_ID,
    placement: 'above-data',
    create: () => {
      let canvas: HTMLCanvasElement | null = null;
      let ctx: CanvasRenderingContext2D | null = null;
      return {
        mount(el: HTMLCanvasElement) {
          canvas = el;
          ctx = el.getContext('2d');
        },
        hasContent(args: RendererLayerArgs) {
          return Boolean(args.data);
        },
        render(args: RendererLayerArgs) {
          if (!canvas || !ctx) return;
          paintAdminStructure(ctx, canvas, args);
        },
        destroy() {
          canvas = null;
          ctx = null;
        },
      };
    },
  });
}
