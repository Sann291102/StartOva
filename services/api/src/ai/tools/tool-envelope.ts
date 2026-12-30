/**
 * Canonical envelope and safety constants for Tara AI's scoped tool registry.
 *
 * Every tool returns a `ToolEnvelope` so the LLM and UI can always distinguish
 * live facts, closed-market values, stale data, restricted capabilities, and
 * backend outages — never mistaking a missing field for zero.
 */

export type ToolStatus = 'ok' | 'stale' | 'unavailable' | 'restricted' | 'error';
export type ToolFreshness = 'live' | 'closed' | 'stale' | 'unknown';

export interface ToolEnvelope<T = unknown> {
  tool: string;
  status: ToolStatus;
  source: string;
  asOf: string | null;
  freshness: ToolFreshness;
  missingFields: string[];
  data: T | null;
  note?: string;
}

export interface ToolTraceEntry {
  tool: string;
  status: ToolStatus;
  source: string;
  freshness: ToolFreshness;
  durationMs: number;
  asOf: string | null;
}

export interface EvidenceRef {
  kind:
    | 'quote'
    | 'candle'
    | 'structure'
    | 'breadth'
    | 'sector'
    | 'derivatives'
    | 'news'
    | 'research'
    | 'concept'
    | 'agent_run';
  source: string;
  symbol?: string;
  timeframe?: string;
  asOf: string | null;
  freshness: ToolFreshness;
  method: string;
  limitations: string[];
}

export interface RequestedUiAction {
  action: Record<string, unknown>;
  status: 'requested';
}

export const MAX_TOOL_ROUNDS = 6;
export const MAX_TOOL_CALLS_PER_ROUND = 8;
export const TOOL_TIMEOUT_MS = 8_000;
export const MAX_TOOL_LOOP_MS = 25_000;

/**
 * Closed list of the tool names Tara may call: the StartOva AI Blueprint, and since
 * 2026-12-30 the chart, the statistics, the agents' findings and the caller's own paper trades.
 * Order, trade, billing, broker-credential, account-deletion, admin, and
 * agent start/stop capabilities are intentionally absent from this list.
 */
export const TARA_TOOL_NAMES = [
  'get_market_overview',
  'get_instrument_quote',
  'get_historical_candles',
  'get_market_breadth',
  'get_sector_performance',
  'get_derivatives_summary',
  'get_structure_findings',
  'get_footprint_summary',
  'get_chart_context',
  'get_drawing_metadata',
  'get_market_structure',
  'get_quant_context',
  'get_agent_observations',
  'get_historical_decisions',
  'create_chart_drawing',
  'remove_chart_drawing',
  'compare_instruments',
  'get_company_research',
  'get_market_news',
  'search_knowledge_and_research',
  'get_previous_analysis',
  'get_agent_activity',
  'execute_ui_action',
] as const;

export type TaraToolName = (typeof TARA_TOOL_NAMES)[number];

/** Safe regex for ticker symbols admitted into tool arguments. */
export const SAFE_SYMBOL_RE = /^[A-Z0-9&_-]{1,24}$/i;

export const ALLOWED_UI_ROUTES = new Set([
  '/dashboard',
  '/trade',
  '/markets',
  '/crypto',
  '/forex',
  '/news',
  '/portfolio',
  '/research',
  '/learning',
  '/sentinel',
  '/settings',
  '/profile',
  '/notifications',
  '/discipline',
]);

export const ALLOWED_UI_LAYOUTS = new Set([
  'scalping',
  'swing',
  'options',
  'learning',
  'research',
  'minimal',
]);

export const ALLOWED_UI_THEMES = new Set(['light', 'dark', 'high-contrast']);
export const ALLOWED_UI_TIMEFRAMES = new Set(['1m', '5m', '15m', '1H', '1D', '1W']);
export const ALLOWED_UI_PANELS = new Set([
  'watchlist',
  'chart',
  'blotter',
  'optionChain',
  'orderTicket',
  'depth',
  'sentinel',
  'news',
  'portfolio',
  'learning',
  'research',
]);

export function okEnvelope<T>(
  tool: string,
  source: string,
  data: T,
  opts: {
    asOf?: string | null;
    freshness?: ToolFreshness;
    missingFields?: string[];
    status?: ToolStatus;
    note?: string;
  } = {},
): ToolEnvelope<T> {
  return {
    tool,
    status: opts.status ?? 'ok',
    source,
    asOf: opts.asOf ?? null,
    freshness: opts.freshness ?? 'unknown',
    missingFields: opts.missingFields ?? [],
    data,
    ...(opts.note ? { note: opts.note } : {}),
  };
}

export function unavailableEnvelope(
  tool: string,
  source: string,
  note: string,
  opts: { status?: ToolStatus; asOf?: string | null; missingFields?: string[] } = {},
): ToolEnvelope<null> {
  return {
    tool,
    status: opts.status ?? 'unavailable',
    source,
    asOf: opts.asOf ?? null,
    freshness: 'unknown',
    missingFields: opts.missingFields ?? [],
    data: null,
    note,
  };
}

export async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function normalizeSymbolList(raw: unknown, max = 5): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const sym = item.trim().toUpperCase();
    if (!SAFE_SYMBOL_RE.test(sym) || seen.has(sym)) continue;
    seen.add(sym);
    out.push(sym);
    if (out.length >= max) break;
  }
  return out;
}
