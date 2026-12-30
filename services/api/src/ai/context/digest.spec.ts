import { describe, expect, it } from 'vitest';
import { evaluateCompliance } from '../compliance/compliance.rules';
import { analyzeEvidenceBundle } from '../orchestrator/research-coordinator';
import { okEnvelope, unavailableEnvelope, type ToolEnvelope } from '../tools/tool-envelope';
import { sanitizeChartReading } from './chart-reading';
import { READING } from './chart-reading.spec';
import { digest } from './digest';

const chart = sanitizeChartReading({ ...READING, breaks: [{ type: 'BOS', direction: 'bullish', level: 25480, close: 25495, at: '2026-12-23T09:30:00.000Z', barsAgo: 40 }, ...READING.breaks] })!;
const agents = okEnvelope('get_agent_observations', 'decision-record(1)', { sides: [{ side: 'bullish', state: 'waiting_retest', summary: 'Waiting for the first retest.', agrees: 3, disagrees: 2 }], conflicts: ['On the bullish record Zone fresh agree, but VWAP side (Last close is below session VWAP) do not.'] });
const quant = okEnvelope('get_quant_context', 'postgres-candle(dhan)', { sentences: ['A usual day of NIFTY is now about 0.80% up or down.'] });
const run = (question: string, envelopes: Array<ToolEnvelope<unknown>> = [agents, quant, unavailableEnvelope('get_market_news', 'news-rss', 'No news headlines available right now.')], c: typeof chart | null = chart) => digest({ question, chart: c ?? undefined, envelopes, summary: analyzeEvidenceBundle(envelopes) });

describe('an answer without a model', () => {
  it('tells what changed in order, who disagrees and what is missing', () => {
    const text = run('Why did the market suddenly reverse?');
    expect(text).toContain('What broke, in order');
    const order = text.slice(text.indexOf('What broke, in order'));
    expect(order.indexOf('BOS, bullish')).toBeGreaterThan(0);
    expect(order.indexOf('BOS, bullish')).toBeLessThan(order.indexOf('CHoCH, bearish'));
    expect(text).toContain('Where it does not fit together');
    expect(text).toContain('VWAP side');
    expect(text).toContain('No news headlines available right now.');
    expect(text).toContain('I do not name a cause');
  });
  it('reads the records for a question about a drawing, and leaves them out otherwise', () => {
    expect(run('What does the BOS you drew stand on?')).toContain('What I drew here');
    expect(run('How is the volume?')).not.toContain('What I drew here');
  });
  it('says each disagreement once', () => expect(run('why do the agents disagree').match(/VWAP side/g)).toHaveLength(1));
  it('says that prices are old', () => expect(run('what happened', [], { ...chart, fresh: 'late' })).toContain('they may be old'));
  it('passes the gate every answer has to pass', () => {
    for (const q of ['why did it reverse', 'what did you draw', 'is a breakout likely', 'why did our strategy continue taking long positions']) expect(evaluateCompliance(run(q)).findings, q).toEqual([]);
  });
  it('is empty when nothing was measured', () => expect(run('hello', [], null)).toBe(''));
  it('puts what was asked for first', () => {
    const none = unavailableEnvelope('get_historical_decisions', 'own-paper-orders', 'No filled paper order of yours in the last 7 days.');
    const trades = run('Why did our strategy continue taking long positions?', [agents, quant, none]);
    expect(trades).toMatch(/^\*\*Your paper trades\*\*\n• No filled paper order of yours/);
    expect(trades.match(/No filled paper order/g)).toHaveLength(1);
    expect(run('why do the agents disagree')).toMatch(/^\*\*What the agents found on NIFTY/);
    expect(run('How volatile is it?')).toMatch(/^\*\*From the past/);
  });
  it('leads with what is missing when that was asked for', () => {
    const none = unavailableEnvelope('get_quant_context', 'postgres-candle', 'Too few finished daily bars of NIFTY for statistics (6, 25 needed).');
    expect(run('How volatile is it?', [none])).toMatch(/^\*\*From the past\*\*\n• Too few finished daily bars/);
  });
  it('never answers with the open chart when nothing is stored of the share that was named', () => {
    const text = digest({ question: 'What did the agents find on BSE?', focus: 'BSE', chart, envelopes: [unavailableEnvelope('get_agent_observations', 'entitlements', 'This is a part of StartOva Intelligence, which is not open on this account.')], summary: null });
    expect(text).toMatch(/^\*\*What the agents found on BSE\*\*\n• This is a part of StartOva Intelligence/);
    expect(text).not.toContain('NIFTY');
  });
  it('does not lay the open chart over another instrument', () => {
    const s = okEnvelope('get_market_structure', 'postgres-candle(dhan)', { symbol: 'TCS', timeframe: '15m', lastClose: 3500, structure: { state: 'uptrend', event: null, direction: null }, behaviour: { read: 'continuation', evidence: [] }, session: null }, { asOf: '2026-12-24T09:45:00.000Z' });
    const text = run('What happened in TCS?', [s]);
    expect(text).toContain('TCS on 15m, from finished bars');
    expect(text).toContain('Structure: higher highs and higher lows.');
    expect(text).not.toContain('NIFTY on 15m');
  });
});
