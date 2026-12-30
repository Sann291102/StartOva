import { breaksInOrder, chartFacts, drawingFacts, isStale, istTime, type ChartReading } from './chart-reading';
import type { ResearchBundleSummary } from '../orchestrator/research-coordinator';
import type { ToolEnvelope } from '../tools/tool-envelope';

/**
 * An answer from the measured facts alone, for when no language model can be asked.
 *
 * It lists what was found, where it does not fit together and what is missing. It names no
 * cause: weighing one is what the model is for, and a sentence that pretends to would be made up.
 */
export interface DigestInput { question: string; chart?: ChartReading; envelopes: ReadonlyArray<ToolEnvelope<unknown>>; summary: ResearchBundleSummary | null }

const DRAWINGS = /\b(draw|drew|drawn|drawings?|marked|line|zone|level|bos|choch|order block|structure)\b/i;
const HISTORY = /\b(break ?outs?|break ?downs?|volatil\w*|usual|unusual|often|probab\w*|risk|past|history|historical|statistic\w*|beta|correlat\w*|why|suddenly|move[ds]?|fell?|rose|reverse\w*)\b/i;
const CHANGED = /\b(revers\w*|chang\w*|happen\w*|turn(ed)?|beginning|story|why)\b/i;
const at = <T>(envelopes: DigestInput['envelopes'], tool: string): T | null => { const e = envelopes.find((x) => x.tool === tool); return e && (e.status === 'ok' || e.status === 'stale') ? (e.data as T) : null; };
const section = (title: string, lines: ReadonlyArray<string>) => (lines.length ? `**${title}**\n${lines.map((l) => `• ${l}`).join('\n')}` : '');
const price = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n);

interface Structure { symbol: string; timeframe: string; lastClose: number; structure: { state: string; event: string | null; direction: string | null }; behaviour: { read: string; evidence: string[] }; session: { changeFromOpenPct: number | null; direction: string; regime: string | null } | null }
interface Agents { sides: Array<{ side: string; state: string; summary: string; agrees: number; disagrees: number }>; conflicts: string[] }
interface Decision { at: string; symbol: string; side: string; placedBy: string; decision: { strategy: string | null; view: string; supports: string[]; against: string[]; outcome: { result: string; exit: string | null } | null } | null }

export function digest({ question, chart, envelopes, summary }: DigestInput): string {
  const s = at<Structure>(envelopes, 'get_market_structure'), agents = at<Agents>(envelopes, 'get_agent_observations'), quant = at<{ sentences: string[] }>(envelopes, 'get_quant_context'), own = at<Decision[]>(envelopes, 'get_historical_decisions');
  const other = !!s && (!chart || s.symbol !== chart.symbol), first = envelopes.find((e) => e.tool === 'get_market_structure');
  const parts = [
    chart && !other ? section(`${chart.symbol} on ${chart.timeframe}, as the chart measures it`, chartFacts(chart)) : '',
    chart && !other && CHANGED.test(question) && chart.breaks.length > 1 ? section('What broke, in order', breaksInOrder(chart)) : '',
    chart && !other && DRAWINGS.test(question) ? section('What I drew here', drawingFacts(chart).slice(0, 4)) : '',
    other && s ? section(`${s.symbol} on ${s.timeframe}, from stored bars`, [`Last close ${price(s.lastClose)}, bar of ${first?.asOf ? istTime(first.asOf) : 'unknown time'} IST.`, `Structure: ${s.structure.state}${s.structure.event ? `, newest event ${s.structure.event.replace(/-/g, ' ')} (${s.structure.direction})` : ''}.`, ...(s.session?.changeFromOpenPct != null ? [`${Math.abs(s.session.changeFromOpenPct)}% ${s.session.changeFromOpenPct >= 0 ? 'up' : 'down'} from its open${s.session.regime ? `, day type ${s.session.regime}` : ''}.`] : []), ...s.behaviour.evidence.slice(0, 3)]) : '',
    agents ? section('What the agents found', [...agents.sides.map((x) => `${x.side}, ${x.state.replace(/_/g, ' ')}: ${x.summary} ${x.agrees} checks agree, ${x.disagrees} do not.`)]) : '',
    own ? section('Your paper trades', own.slice(0, 5).map((d) => `${istTime(d.at)}: ${d.symbol}, ${d.placedBy === 'agent' ? `placed by the agent (${d.decision?.strategy ?? 'no reason recorded'}, ${d.decision?.view ?? 'no view recorded'})` : 'placed by you'}.${d.decision?.against.length ? ` Against it at that moment: ${d.decision.against.slice(0, 3).join('; ')}.` : ''}`)) : '',
    quant && HISTORY.test(question) ? section('From the stored past', quant.sentences.slice(0, 4)) : '',
    section('Where it does not fit together', [...new Set([...(agents?.conflicts ?? []), ...(summary?.contradictions ?? []).filter((c) => c.topic !== 'Agents of one record').map((c) => `${c.topic}: ${c.evidenceA}, but ${c.evidenceB}.`)])]),
    section('What I do not have', [...(chart && !other && isStale(chart) ? ['A live price: the chart shows its last bars, and they may be old.'] : []), ...envelopes.filter((e) => e.data !== null && (e.freshness === 'stale' || e.status === 'stale')).map((e) => `Current ${WHAT[e.tool] ?? 'figures of one source'}: the newest are ${e.asOf ? `of ${istTime(e.asOf)}` : 'of an unknown time'}.`), ...missing(envelopes)]),
  ].filter(Boolean);
  return parts.length ? `${parts.join('\n\n')}\n\nThese are measured facts. I have no AI model to weigh them right now, so I do not name a cause.` : '';
}

const WHAT: Record<string, string> = { get_market_overview: 'index prices', get_instrument_quote: 'prices', get_market_breadth: 'market breadth', get_sector_performance: 'sector figures', get_derivatives_summary: 'option figures', get_market_structure: 'stored bars', get_quant_context: 'daily bars', get_agent_observations: 'records of the agents', get_market_news: 'news' };
/** Said once per source, in the words the source gave. */
const missing = (envelopes: DigestInput['envelopes']) => [...new Set(envelopes.filter((e) => e.data === null && e.note).map((e) => e.note!))].slice(0, 4);
