import { breaksInOrder, chartFacts, drawingFacts, isStale, istTime, stamp, type ChartReading } from './chart-reading';
import type { ResearchBundleSummary } from '../orchestrator/research-coordinator';
import type { ToolEnvelope } from '../tools/tool-envelope';

/**
 * An answer from the measured facts alone, for when no language model can be asked.
 *
 * It lists what was found, where it does not fit together and what is missing. It names no
 * cause: weighing one is what the model is for, and a sentence that pretends to would be made up.
 */
export interface DigestInput { question: string; /** The instrument the question is about. */ focus?: string | null; chart?: ChartReading; envelopes: ReadonlyArray<ToolEnvelope<unknown>>; summary: ResearchBundleSummary | null }

const DRAWINGS = /\b(draw|drew|drawn|drawings?|marked|line|zone|level|bos|choch|order block|structure)\b/i;
const HISTORY = /\b(break ?outs?|break ?downs?|volatil\w*|usual|unusual|often|probab\w*|risk|past|history|historical|statistic\w*|beta|correlat\w*|why|suddenly|move[ds]?|fell?|rose|reverse\w*)\b/i;
const AGENTS = /\b(agents?|disagree\w*|contradict\w*|conflict\w*)\b/i;
const TRADES = /\b(strateg\w+|decisions?|(my|our|paper) trades?|long(-| )side|short(-| )side|(long|short) positions?)\b/i;
const NUMBERS = /\b(volatil\w*|statistic\w*|probab\w*|how often|usual|unusual|beta|correlat\w*|risk)\b/i;
const CHANGED = /\b(revers\w*|chang\w*|happen\w*|turn(ed)?|beginning|story|why)\b/i;
const at = <T>(envelopes: DigestInput['envelopes'], tool: string): T | null => { const e = envelopes.find((x) => x.tool === tool); return e && (e.status === 'ok' || e.status === 'stale') ? (e.data as T) : null; };
const section = (title: string, lines: ReadonlyArray<string>) => (lines.length ? `**${title}**\n${lines.map((l) => `• ${l}`).join('\n')}` : '');
const price = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n);

interface Structure { symbol: string; timeframe: string; lastClose: number; structure: { state: string; event: string | null; direction: string | null }; behaviour: { read: string; evidence: string[] }; session: { changeFromOpenPct: number | null; direction: string; regime: string | null } | null }
interface Agents { sides: Array<{ side: string; state: string; summary: string; agrees: number; disagrees: number }>; conflicts: string[] }
interface Decision { at: string; symbol: string; side: string; placedBy: string; decision: { strategy: string | null; view: string; supports: string[]; against: string[]; outcome: { result: string; exit: string | null } | null } | null }

export function digest({ question, focus, chart, envelopes, summary }: DigestInput): string {
  const s = at<Structure>(envelopes, 'get_market_structure'), agents = at<Agents>(envelopes, 'get_agent_observations'), quant = at<{ sentences: string[] }>(envelopes, 'get_quant_context'), own = at<Decision[]>(envelopes, 'get_historical_decisions');
  const trades = envelopes.find((e) => e.tool === 'get_historical_decisions'), found = envelopes.find((e) => e.tool === 'get_agent_observations'), past = envelopes.find((e) => e.tool === 'get_quant_context');
  // The chart on the screen is not laid over a question about another instrument, also when nothing is stored of that one.
  const about = focus ?? s?.symbol ?? chart?.symbol, here = !!chart && about === chart.symbol, first = envelopes.find((e) => e.tool === 'get_market_structure');
  const asked = TRADES.test(question) && trades ? 'trades' : AGENTS.test(question) && found ? 'agents' : NUMBERS.test(question) && past ? 'numbers' : null;
  const nothing = (e: ToolEnvelope<unknown> | undefined) => (e?.data === null && e.note ? [e.note] : []);
  const parts = {
    chart: here ? section(`${chart.symbol} on ${chart.timeframe}, as the chart measures it`, asked ? chartFacts(chart).filter((l) => /^(Structure|Newest break)|: opened at /.test(l)) : chartFacts(chart)) : '',
    broke: here && CHANGED.test(question) && chart.breaks.length > 1 ? section('What broke, in order', breaksInOrder(chart)) : '',
    drawn: here && DRAWINGS.test(question) ? section('What I drew here', drawingFacts(chart).slice(0, 4)) : '',
    stored: s && !here ? section(`${s.symbol} on ${s.timeframe}, from finished bars`, [`Last close ${price(s.lastClose)}, bar of ${first?.asOf ? stamp(first.asOf) : 'unknown time'}.`, `Structure: ${STATE[s.structure.state] ?? s.structure.state}${s.structure.event ? `, newest event ${s.structure.event.replace(/-/g, ' ')} (${s.structure.direction})` : ''}.`, ...(s.session?.changeFromOpenPct != null ? [`${Math.abs(s.session.changeFromOpenPct)}% ${s.session.changeFromOpenPct >= 0 ? 'up' : 'down'} from its open${s.session.regime ? `, day type ${s.session.regime}` : ''}.`] : []), ...s.behaviour.evidence.slice(0, 3)]) : '',
    agents: section(`What the agents found${about ? ` on ${about}` : ''}`, agents ? [...agents.sides.map((x) => `${x.side === 'bullish' ? 'Bullish' : 'Bearish'} record, ${x.state.replace(/_/g, ' ')}: ${x.summary} ${x.agrees} checks agree, ${x.disagrees} do not.`), ...(found?.asOf ? [`Looked at last on ${stamp(found.asOf)}.`] : [])] : asked === 'agents' ? nothing(found) : []),
    trades: section('Your paper trades', own ? own.slice(0, 5).map(tradeWords) : asked === 'trades' ? nothing(trades) : []),
    numbers: section('From the past', quant ? (asked === 'numbers' || HISTORY.test(question) ? quant.sentences.slice(0, asked === 'numbers' ? 6 : 4) : []) : asked === 'numbers' ? nothing(past) : []),
    against: section('Where it does not fit together', [...new Set([...(agents?.conflicts ?? []), ...(summary?.contradictions ?? []).filter((c) => c.topic !== 'Agents of one record').map((c) => `${c.topic}: ${c.evidenceA}, but ${c.evidenceB}.`)])]),
  };
  // What was asked for goes first. The rest is there to set beside it.
  const lead = { trades: [parts.trades, parts.chart, parts.broke, parts.agents], agents: [parts.agents, parts.against, parts.chart], numbers: [parts.numbers, parts.chart], none: [] as string[] }[asked ?? 'none'];
  const said = [...new Set([...lead, parts.chart, parts.broke, parts.drawn, parts.stored, parts.agents, parts.trades, parts.numbers, parts.against].filter(Boolean))];
  const already = said.join('\n'), absent = [
    ...(here && isStale(chart) ? ['A live price: the chart shows its last bars, and they may be old.'] : []),
    ...(about && !here && !s && !agents ? [`Anything measured on ${about}.`] : []),
    ...envelopes.filter((e) => e.data !== null && (e.freshness === 'stale' || e.status === 'stale')).map((e) => `Current ${WHAT[e.tool] ?? 'figures of one source'}: the newest are of ${e.asOf ? stamp(e.asOf) : 'an unknown time'}.`),
    ...missing(envelopes).filter((note) => !already.includes(note)),
  ];
  if (!said.length && !absent.length) return '';
  return `${[...said, section('What I do not have', absent)].filter(Boolean).join('\n\n')}\n\nThese are measured facts. I have no AI model to weigh them right now, so I do not name a cause.`;
}

/** One paper trade: when, what, who, what spoke against it then, and how it ended. The end is no verdict on the decision. */
function tradeWords(d: Decision): string {
  const by = d.placedBy === 'agent' ? `placed by the agent (${d.decision?.strategy ?? 'no reason recorded'}, ${d.decision?.view ?? 'no view recorded'})` : 'placed by you', end = d.decision?.outcome;
  return `${istTime(d.at)}: ${d.symbol}, ${by}.${d.decision?.against.length ? ` Against it at that moment: ${d.decision.against.slice(0, 3).join('; ')}.` : ''}${end ? ` It ended as a ${end.result.toLowerCase()}, which does not say if the decision was right.` : ''}`;
}

const STATE: Record<string, string> = { uptrend: 'higher highs and higher lows', downtrend: 'lower highs and lower lows', range: 'no clear order of highs and lows' };
const WHAT: Record<string, string> = { get_market_overview: 'index prices', get_instrument_quote: 'prices', get_market_breadth: 'market breadth', get_sector_performance: 'sector figures', get_derivatives_summary: 'option figures', get_market_structure: 'stored bars', get_quant_context: 'daily bars', get_agent_observations: 'records of the agents', get_market_news: 'news' };
/** Said once per source, in the words the source gave. */
const missing = (envelopes: DigestInput['envelopes']) => [...new Set(envelopes.filter((e) => e.data === null && e.note).map((e) => e.note!))].slice(0, 4);
