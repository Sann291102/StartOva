import type { ChartConfig, VelaTheme } from '@luxalgo/vela';

/**
 * Reads StartOva's live CSS design tokens from `:root` / `<html>` (including
 * user overrides written by `lib/settings/apply.ts`) and translates them into
 * a Vela theme object + live `ChartConfig` patch.
 *
 * Keeps light, dark, high-contrast, hollow up-candles, grid visibility,
 * crosshair visibility, and custom `--candle-up` / `--candle-down` overrides
 * in sync across every Vela chart surface — including MarketOverview's area
 * mode (fixing the legacy TradeChart bug that dropped custom candle colors on
 * area data updates) and the admin Intelligence chart.
 */

export interface StartOvaChartAppearance {
  showChartGrid: boolean;
  showCrosshair: boolean;
  hollowUpCandles: boolean;
}

export interface ResolvedStartOvaTheme {
  theme: VelaTheme;
  upColor: string;
  downColor: string;
  greenBg: string;
  redBg: string;
  borderColor: string;
  border2Color: string;
  mutedColor: string;
  textColor: string;
  bgColor: string;
  cardColor: string;
}

function cssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

export function readStartOvaTheme(): ResolvedStartOvaTheme {
  const bgColor = cssVar('--bg', '#0d1524');
  const cardColor = cssVar('--card', '#131e33');
  const textColor = cssVar('--text', '#e2e8f0');
  const mutedColor = cssVar('--muted', '#8ea0c4');
  const borderColor = cssVar('--border', '#1e2c47');
  const border2Color = cssVar('--border2', '#2a3a5c');
  const green = cssVar('--green', '#26a69a');
  const red = cssVar('--red', '#ef5350');
  const upColor = cssVar('--candle-up', green) || green;
  const downColor = cssVar('--candle-down', red) || red;
  const greenBg = cssVar('--green-bg', 'rgba(38, 166, 154, 0.16)');
  const redBg = cssVar('--red-bg', 'rgba(239, 83, 80, 0.16)');

  const theme: VelaTheme = {
    background: cardColor,
    // Use `--text` for Vela UI chrome contrast (>4.5:1 across dark/light/high-contrast).
    textColor,
    gridColor: borderColor,
    borderColor: border2Color,
    upColor,
    downColor,
    fontFamily: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  };

  return {
    theme,
    upColor,
    downColor,
    greenBg,
    redBg,
    borderColor,
    border2Color,
    mutedColor,
    textColor,
    bgColor,
    cardColor,
  };
}

/**
 * Builds a partial `ChartConfig` patch that preserves StartOva's appearance
 * preferences (grid, crosshair, hollow up-candles, area direction color) and
 * pins the display timezone to `Asia/Kolkata` (IST).
 */
export function buildVelaConfigPatch(
  resolved: ResolvedStartOvaTheme,
  appearance: StartOvaChartAppearance,
  opts?: { areaDirection?: 'up' | 'down'; timezone?: string; fontSize?: number },
): Partial<ChartConfig> {
  const areaUp = opts?.areaDirection !== 'down';
  const gridColor = appearance.showChartGrid ? resolved.borderColor : 'transparent';

  return {
    layout: {
      background: resolved.cardColor,
      textColor: resolved.mutedColor,
      fontFamily: resolved.theme.fontFamily,
      fontSize: opts?.fontSize ?? 11,
    },
    grid: {
      vertLines: { visible: appearance.showChartGrid, color: gridColor },
      horzLines: { visible: appearance.showChartGrid, color: gridColor },
    },
    crosshair: {
      color: resolved.mutedColor,
      width: 1,
      style: 'dashed',
      opacity: appearance.showCrosshair ? 0.6 : 0,
      labelBackground: resolved.border2Color,
    },
    timeScale: {
      timezone: opts?.timezone ?? 'Asia/Kolkata',
    },
    candles: {
      upColor: appearance.hollowUpCandles ? 'transparent' : resolved.upColor,
      downColor: resolved.downColor,
      bodyVisible: true,
      borderVisible: appearance.hollowUpCandles,
      borderUpColor: resolved.upColor,
      borderDownColor: resolved.downColor,
      wickVisible: true,
      wickUpColor: resolved.upColor,
      wickDownColor: resolved.downColor,
    },
    area: {
      lineColor: areaUp ? resolved.upColor : resolved.downColor,
      width: 2,
      topColor: areaUp ? resolved.greenBg : resolved.redBg,
      bottomColor: 'transparent',
    },
  };
}

/** Read a live CSS custom property with fallback (safe during SSR). */
export function readCssToken(name: string, fallback = '#888888'): string {
  return cssVar(name, fallback);
}
