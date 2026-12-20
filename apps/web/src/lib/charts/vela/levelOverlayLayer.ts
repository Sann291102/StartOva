import { registerRendererLayer, type RendererLayerArgs } from '@luxalgo/vela/plugin';
import { readCssToken } from './theme';

/**
 * Vela `RendererLayer` for horizontal price lines (strategy strikes,
 * breakevens, optional PDH/PDL and day O/H/L levels). Draws right-aligned
 * axis tags so lines stay readable across light, dark, and high-contrast
 * themes without creating editable user drawings.
 */

export const STARTOVA_LEVELS_LAYER_ID = 'startova-levels';

export interface VelaLevelSpec {
  price: number;
  title: string;
  colorToken?: string;
  dashed?: boolean;
}

let registered = false;

export function ensureStartOvaLevelsLayer(): void {
  if (registered) return;
  registered = true;
  registerRendererLayer({
    id: STARTOVA_LEVELS_LAYER_ID,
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
          return Array.isArray(args.data) && args.data.length > 0;
        },
        render(args: RendererLayerArgs) {
          if (!canvas || !ctx) return;
          const lines = Array.isArray(args.data) ? (args.data as VelaLevelSpec[]) : [];
          const dpr = args.coords.dpr || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
          const width = args.coords.width || canvas.clientWidth || canvas.width / dpr;
          const height = args.coords.height || canvas.clientHeight || canvas.height / dpr;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          if (lines.length === 0 || width <= 0 || height <= 0) return;

          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.beginPath();
          ctx.rect(0, args.bounds.top, width, args.bounds.height);
          ctx.clip();

          const plateBg = readCssToken('--card', args.theme.background);
          ctx.font = `600 10.5px ${args.theme.fontFamily || 'ui-sans-serif, system-ui, sans-serif'}`;
          ctx.textBaseline = 'middle';

          for (const spec of lines) {
            if (!Number.isFinite(spec.price)) continue;
            const y = args.coords.priceToY(spec.price, args.scale, args.bounds);
            if (!Number.isFinite(y) || y < args.bounds.top || y > args.bounds.top + args.bounds.height) continue;
            const color = readCssToken(spec.colorToken ?? '--muted', '#8ea0c4');
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.setLineDash(spec.dashed ? [5, 4] : []);
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(width, y);
            ctx.stroke();
            ctx.setLineDash([]);

            if (spec.title) {
              const padX = 5;
              const tw = ctx.measureText(spec.title).width;
              const bw = tw + padX * 2;
              const bh = 16;
              const bx = Math.max(0, width - bw - 4);
              const by = Math.max(args.bounds.top, Math.min(y - bh - 2, args.bounds.top + args.bounds.height - bh));
              ctx.globalAlpha = 0.92;
              ctx.fillStyle = plateBg;
              ctx.fillRect(bx, by, bw, bh);
              ctx.strokeStyle = color;
              ctx.strokeRect(bx, by, bw, bh);
              ctx.globalAlpha = 1;
              ctx.fillStyle = color;
              ctx.fillText(spec.title, bx + padX, by + bh / 2);
            }
          }

          ctx.restore();
        },
        destroy() {
          canvas = null;
          ctx = null;
        },
      };
    },
  });
}
