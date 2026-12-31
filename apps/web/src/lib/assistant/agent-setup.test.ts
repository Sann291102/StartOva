import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChartDrawing } from '../charts/drawings';
import { useWorkspaceStore } from '../store/workspaceStore';
import { SETUP_SOURCE, type SetupView } from '../trade/setup';
import { offerSetup } from '../trade/setupHand';
import { validateAction } from './brain';
import { planUtterance } from './planner';
import { agentSetup } from './setupHands';
import { verifyAction, type WorkspaceSnapshot } from './verify';

const now = new Date('2026-12-31T07:00:00Z');
const actions = (text: string) => planUtterance(text, now).steps.map((s) => s.action);
const DRAW = { type: 'agentSetup', op: 'draw' }, REMOVE = { type: 'agentSetup', op: 'remove' };

describe('what she understands', () => {
  it.each([
    // As the owner typed it on 31 December.
    'draw long position for the agent and also agents setup',
    'draw the setup', 'Tara, draw the setup', 'draw setup', 'please draw the setup again', 'show me the setup', 'show the setup on the chart', 'draw the setup of this trade',
    "draw the agent's setup", 'draw agents setup', 'draw the agents setups', 'show the agent setup', "mark the agent’s set-up",
    "draw the agent's position", 'draw agent position', 'draw the position of the agent', 'draw the long position of the agent', 'draw the short position of the agent', "draw the agent's trade", 'plot the trade of the agent',
    "show the agent's trade on the chart", 'draw the setup and the long position', 'draw a long position', 'draw the short position on the chart', 'mark long position here', 'draw the long position and the setup', 'draw the long and short position',
  ])('%s: the setup, once', (text) => expect(actions(text)).toEqual([DRAW]));

  it.each(['remove the setup', "hide the agent's setup", 'clear the agents setup', 'take off the setup', "remove the agent's long position from the chart"])('%s: off again', (text) => expect(actions(text)).toEqual([REMOVE]));

  it('draws the other things of the sentence too', () => {
    expect(actions("draw the agent's setup and support and resistance").map((a) => a.type)).toEqual(['agentSetup', 'chartIndicator']);
    expect(actions('draw the setup and mark the order block').filter((a) => a.type !== 'chartFocus').map((a) => a.type)).toEqual(['agentSetup', 'chartStudy']);
  });

  it('opens the chart that is named first', () => {
    expect(actions("draw the agent's setup on RELIANCE").map((a) => a.type)).toEqual(['selectSymbol', 'navigate', 'agentSetup']);
  });

  it.each(['what is a trading setup', 'what is a long position', 'show me positions', 'draw support and resistance', 'draw the trend line', 'apply the scalping layout', 'use the long/short position tool', 'add short position tool', 'how do agents find a setup', 'remove the long position', 'show me the agents', 'which setups did the agents find today', 'draw the strategy', 'show me the setups', 'show trade setups'])('%s: something else', (text) =>
    expect(actions(text).some((a) => a.type === 'agentSetup')).toBe(false));

  it.each(['exit the agent position', 'exit the agent trade', 'buy what the agent bought', 'draw the setup and buy 50 lots', "draw every user's positions"])('%s: refused as before', (text) => {
    const plan = planUtterance(text, now);
    expect(plan.intent).toBe('refusal');
    expect(plan.steps).toEqual([]);
  });

  it('a model cannot ask for it, and the action has no room for a price', () => {
    expect(validateAction({ type: 'agentSetup', op: 'draw' })).toBeNull();
    expect(validateAction({ type: 'agentSetup', op: 'draw', entry: 820, stop: 700 })).toBeNull();
  });
});

const VIEW: SetupView = {
  id: 's1', agent: 'Test Agent', strategy: 'Test rule', symbol: 'BANKNIFTY', timeframe: '15m', side: 'short', decidedAt: '2026-12-31T06:00:00Z', candleAt: '2026-12-31T05:45:00Z', prices: true,
  steps: [{ key: 'sweep', label: 'Sweep', result: 'pass', text: '', at: 1 }, { key: 'gap', label: 'Gap', result: 'not_assessed', text: '', at: null }, { key: 'return', label: 'Return', result: 'pass', text: '', at: 2 }],
  plan: { entry: 62_000, stop: null, target: null },
  contract: { symbol: 'BANKNIFTY27JAN62300PE', optionType: 'PE', strike: 62_300, expiry: '2027-01-25', plan: { entry: 820, stop: 738, target: 984 } },
  proof: null,
  live: { status: 'open', quantity: 120, entry: 820, entryAt: '2026-12-31T06:00:10Z', stop: 738, exit: null, exitAt: null, exitReason: null, realizedPnl: null },
};
const KEY = 'BANKNIFTY|62300-PE-25 Jan|15m';
const shape = { id: 'x', kind: 'level', tag: 'study', source: SETUP_SOURCE, direction: 'neutral', price: 820, fromTime: 1 } as ChartDrawing;

describe('what she does and says', () => {
  const said: Array<{ text: string; draws?: boolean }> = [];
  const answer = (text: string, _steps: string[], more?: { draws?: boolean }) => { said.push({ text, ...more }); };
  const run = async (op: 'draw' | 'remove' = 'draw') => { const done = agentSetup(op, answer); await vi.runAllTimersAsync(); await done; };
  const put = (shapes: ChartDrawing[]) => useWorkspaceStore.getState().replaceChartDrawingsBySource(KEY, SETUP_SOURCE, shapes);
  beforeEach(() => { vi.useFakeTimers(); said.length = 0; put([]); });
  afterEach(() => { offerSetup(null); vi.useRealTimers(); });

  it('draws the trade the agent made, and tells its levels and steps', async () => {
    offerSetup({ state: 'ready', setup: VIEW, draw: () => { put([]); setTimeout(() => put([shape]), 900); } });
    await run();
    expect(said).toHaveLength(1);
    expect(said[0]!.draws).toBe(true);
    expect(said[0]!.text).toContain('Long Position on BANKNIFTY 62300 PE');
    expect(said[0]!.text).toMatch(/entry 820\.00.*stop 738\.00.*target 984\.00.*1 to 2\.00/);
    expect(said[0]!.text).toMatch(/Sweep, Return/);
    expect(said[0]!.text).not.toContain('Gap');
  });

  it('tells an account without the agent’s prices only its own fill', async () => {
    const own: SetupView = { ...VIEW, prices: false, plan: null, contract: { ...VIEW.contract!, plan: null }, live: { ...VIEW.live!, stop: null } };
    offerSetup({ state: 'ready', setup: own, draw: () => put([shape]) });
    await run();
    expect(said[0]!.text).toContain('820.00');
    expect(said[0]!.text).not.toMatch(/738|984|stop \d|target \d/);
    expect(said[0]!.text).toMatch(/own levels are not shown/);
  });

  it('waits while the trade is still being read', async () => {
    offerSetup({ state: 'loading' });
    setTimeout(() => offerSetup({ state: 'ready', setup: VIEW, draw: () => put([shape]) }), 2_000);
    await run();
    expect(said[0]!.draws).toBe(true);
  });

  it.each([
    [null, /Positions/], [{ state: 'no_trade' } as const, /no agent holds a trade/i], [{ state: 'failed' } as const, /cannot be loaded/],
    [{ state: 'none', text: 'The setup of this trade is not recorded, so nothing is drawn.' } as const, /not recorded/], [{ state: 'loading' } as const, /still/],
  ])('with nothing to draw she says why (%#)', async (hand, words) => {
    offerSetup(hand);
    await run();
    expect(said).toHaveLength(1);
    expect(said[0]!.text).toMatch(words);
    expect(said[0]!.draws).toBeFalsy();
  });

  it('does not claim a drawing that did not come', async () => {
    offerSetup({ state: 'ready', setup: VIEW, draw: () => put([]) });
    await run();
    expect(said[0]!.text).toMatch(/not (?:drawn|on the chart)/i);
    expect(said[0]!.draws).toBeFalsy();
  });

  it('takes it off, and says so when it was not there', async () => {
    useWorkspaceStore.setState({ chartSeries: { seriesKey: KEY, candles: [], lastPrice: null } as never });
    put([shape]);
    await run('remove');
    expect(useWorkspaceStore.getState().chartDrawings?.drawings ?? []).toEqual([]);
    await run('remove');
    expect(said.map((s) => s.text)).toEqual([expect.stringMatching(/gone/i), expect.stringMatching(/not drawn/i)]);
  });
});

describe('the check after it', () => {
  const snap = { chartSeriesKey: KEY, drawingsSeriesKey: KEY, drawingSources: [SETUP_SOURCE], nothingFor: [], chartOnScreen: true, chartDrawable: true } as unknown as WorkspaceSnapshot;
  it('reads the chart back', () => {
    expect(verifyAction({ type: 'agentSetup', op: 'draw' }, snap)?.ok).toBe(true);
    expect(verifyAction({ type: 'agentSetup', op: 'draw' }, { ...snap, drawingSources: [] })?.ok).toBe(false);
    expect(verifyAction({ type: 'agentSetup', op: 'draw' }, { ...snap, drawingSources: [], nothingFor: [SETUP_SOURCE] })?.ok).toBe(true);
    expect(verifyAction({ type: 'agentSetup', op: 'remove' }, snap)?.ok).toBe(false);
  });
});
