import type { ChatResearchSummary, ChatToolTrace } from './chatClient';

/** What an answer stands on, in the words of the app: one line per source, with its time and its state. */
export interface EvidenceLine { name: string; state: 'live' | 'closed' | 'old' | 'missing' | 'known'; asOf: string | null }
export interface Evidence { lines: EvidenceLine[]; agreement: string | null }

const NAMES: Record<string, string> = {
  get_market_overview: 'Indices and VIX', get_instrument_quote: 'Prices', get_historical_candles: 'Stored bars', get_market_breadth: 'Market breadth', get_sector_performance: 'Sectors', get_derivatives_summary: 'Option chain',
  get_structure_findings: 'Structure records', get_footprint_summary: 'Footprint', get_chart_context: 'The chart you have open', get_drawing_metadata: 'Records of the drawings', get_market_structure: 'Market structure', get_quant_context: 'Statistics of the past',
  get_agent_observations: 'What the agents found', get_historical_decisions: 'Your paper trades', compare_instruments: 'Comparison', get_company_research: 'Company figures', get_market_news: 'News', search_knowledge_and_research: 'Lessons and concepts', get_previous_analysis: 'Earlier analysis', get_agent_activity: 'Activity of the agents',
};
/** The past in numbers is neither live nor closed. Its day says enough. */
const OF_THE_PAST = new Set(['get_quant_context', 'get_historical_decisions', 'get_previous_analysis']);
/** Actions of hers, not sources. */
const HIDDEN = new Set(['execute_ui_action', 'create_chart_drawing', 'remove_chart_drawing', 'unknown_tool']);

export function evidenceOf(traces: readonly ChatToolTrace[] = [], research?: Pick<ChatResearchSummary, 'agreement' | 'contradictions'> | null): Evidence | null {
  const lines = new Map<string, EvidenceLine>();
  for (const t of traces) {
    if (HIDDEN.has(t.tool)) continue;
    const state = t.status !== 'ok' && t.status !== 'stale' ? 'missing' as const : t.freshness === 'stale' || t.status === 'stale' ? 'old' as const : OF_THE_PAST.has(t.tool) ? 'known' as const : t.freshness === 'live' ? 'live' as const : t.freshness === 'closed' ? 'closed' as const : 'known' as const;
    const line = { name: NAMES[t.tool] ?? t.tool, state, asOf: state === 'missing' ? null : t.asOf };
    // Asked twice, the answer that came is the one that counts.
    if (!lines.has(line.name) || lines.get(line.name)!.state === 'missing') lines.set(line.name, line);
  }
  if (!lines.size) return null;
  const agreement = !research || research.agreement === 'Insufficient data' ? null : research.contradictions > 0 ? `${research.contradictions} ${research.contradictions === 1 ? 'point does' : 'points do'} not fit together` : research.agreement === 'High agreement' ? 'No contradiction found' : null;
  return { lines: Array.from(lines.values()), agreement };
}

/** A daily bar is stamped at midnight, Indian or universal. That is a day and no time of the clock. */
const DAY_ONLY = new Set(['00:00', '05:30']);
const WORDS = { live: 'live', closed: 'market closed', old: 'old', missing: 'not available', known: '' } as const;
/** "24 Dec, 14:15 · market closed". */
export function evidenceWords({ state, asOf }: EvidenceLine): string {
  const at = asOf ? new Date(asOf) : null;
  const valid = at && !Number.isNaN(at.getTime()), clock = valid ? at.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : '';
  const when = valid ? at.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', ...(DAY_ONLY.has(clock) ? {} : { hour: '2-digit', minute: '2-digit', hour12: false }) }) : '';
  return [when, WORDS[state]].filter(Boolean).join(' · ');
}
