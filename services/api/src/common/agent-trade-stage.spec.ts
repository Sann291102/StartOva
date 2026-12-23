import { describe, expect, it } from 'vitest';
import { agentStatus } from '../admin/agent-trades.service';
import { agentName } from './agent-names';
import { brainStage, ceoReportLine, intentStage, tradeStatusWord } from './agent-trade-stage';

const trade = (positionStatus: string, entryOrderId: string | null = 'o1') => ({ positionStatus, entryOrderId });

describe('brainStage: a plan or a verdict is never a trade', () => {
  it.each([
    [{ accepted: false, executionRefusal: null, trade: null }, 'NOT_ACCEPTED'],
    [{ accepted: true, executionRefusal: null, trade: null }, 'PLANNED'],
    // SENSEX, 2026-12-23: verdict TRADE, then refused at the contract gate.
    [{ accepted: true, executionRefusal: 'contract-unavailable', trade: null }, 'REFUSED'],
    [{ accepted: true, executionRefusal: 'execution-error', trade: null }, 'FAILED'],
    [{ accepted: true, executionRefusal: null, trade: trade('PENDING', null) }, 'APPROVED'],
    [{ accepted: true, executionRefusal: null, trade: trade('PENDING') }, 'SUBMITTED'],
    [{ accepted: true, executionRefusal: null, trade: trade('OPEN') }, 'OPEN'],
    [{ accepted: true, executionRefusal: null, trade: trade('CLOSED') }, 'CLOSED'],
    [{ accepted: true, executionRefusal: 'order-failed', trade: trade('FAILED') }, 'FAILED'],
  ] as const)('%o -> %s', (input, stage) => {
    expect(brainStage(input)).toBe(stage);
  });
});

describe('intentStage', () => {
  it.each([
    ['PROPOSED', null, 'PLANNED'],
    ['REJECTED', null, 'REFUSED'],
    ['SUBMITTED', null, 'SUBMITTED'],
    ['FILLED', 'OPEN', 'OPEN'],
    ['FILLED', 'CLOSED', 'CLOSED'],
    ['CLOSED', 'CLOSED', 'CLOSED'],
    ['FAILED', null, 'FAILED'],
  ] as const)('%s / %s -> %s', (status, positionState, stage) => {
    expect(intentStage({ status, positionState })).toBe(stage);
  });
});

it('only a trade that was attempted has a status', () => {
  expect(tradeStatusWord('PLANNED')).toBeNull();
  expect(tradeStatusWord('REFUSED')).toBeNull();
  expect(tradeStatusWord('SUBMITTED')).toBe('Executing');
  expect(tradeStatusWord('OPEN')).toBe('Monitoring');
  expect(tradeStatusWord('CLOSED')).toBe('Completed');
  expect(tradeStatusWord('FAILED')).toBe('Failed');
});

describe('ceoReportLine', () => {
  it('never reads as an active trade', () => {
    expect(ceoReportLine('MIDCPNIFTY', ['TRADE'], 'active')).toBe('MIDCPNIFTY: verdict TRADE, passed on to the execution gates (not an order)');
    expect(ceoReportLine('NIFTY', ['WAIT'], 'active')).toBe('NIFTY: verdict WAIT, entry withheld');
    expect(ceoReportLine('NIFTY', ['TRADE'], 'shadow')).toBe('NIFTY: verdict TRADE, recorded only (shadow mode)');
  });
});

describe('agentStatus', () => {
  const base = { open: 0, inFlight: 0, armed: 1, switchOn: true, halted: false, last: null };
  it('says what the agent is doing, and Off when it cannot trade', () => {
    expect(agentStatus(base).status).toBe('Active');
    expect(agentStatus({ ...base, open: 2 }).status).toBe('Monitoring');
    expect(agentStatus({ ...base, open: 2, inFlight: 1 }).status).toBe('Executing');
    expect(agentStatus({ ...base, last: 'Failed' }).status).toBe('Failed');
    expect(agentStatus({ ...base, last: 'Completed' }).status).toBe('Completed');
    expect(agentStatus({ ...base, switchOn: false }).status).toBe('Off');
    expect(agentStatus({ ...base, armed: 0 }).status).toBe('Off');
    expect(agentStatus({ ...base, halted: true }).status).toBe('Off');
    // A switched-off agent still manages what it holds.
    expect(agentStatus({ ...base, open: 1, switchOn: false }).status).toBe('Monitoring');
  });
});

it('an unknown agent is shown by its id, never a guessed name', () => {
  expect(agentName('autonomous-brain')).toBe('Intelligence Trading Agent');
  expect(agentName('some-new-agent')).toBe('some-new-agent');
  expect(agentName(null)).toBeNull();
});
