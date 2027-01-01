import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { TaraToolsService } from '../ai/tools/tara-tools.service';
import type { BacktestChoices } from '../backtest/backtest-choices';
import type { BacktestService } from '../backtest/backtest.service';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { AgentToolsService } from './agent-tools.service';

/** The real protocol handler, asked as a program asks it. Behind it only what the tools hand over is looked at. */
const row = { id: 'b1', label: null, status: 'COMPLETED', failureReason: null, strategyName: 'EMA', symbol: 'NIFTY', timeframe: '1d', startAt: new Date('2026-01-01'), endAt: new Date('2026-02-01'), barCount: 20, totalTrades: 3, totalReturnPct: -1.5, maxDrawdownPct: 2, winRatePct: 33, profitFactor: 0.8, metrics: null, totalFees: 1, totalSlippage: 2, exposurePct: 10 };
function setup() {
  const invoke = vi.fn(async () => ({ ok: true })), create = vi.fn(async () => row), get = vi.fn(async () => row), list = vi.fn(async () => ({ rows: [row] }));
  const tools = new AgentToolsService({ invoke, createContext: (userId: string) => ({ userId }) } as unknown as TaraToolsService, { create, get, list } as unknown as BacktestService, {} as BacktestChoices);
  const handler = createMcpHandler((ctx) => tools.serverFor(ctx));
  const call = async (method: string, params: Record<string, unknown> = {}, userId: string | undefined = 'me') => {
    const res = await handler.fetch(new Request('http://localhost/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }), { authInfo: { token: '', clientId: 'c', scopes: [], extra: { userId } } } as never);
    const text = await res.text(), line = text.split('\n').find((l) => l.startsWith('data:') && l.includes('jsonrpc'));
    return JSON.parse(line ? line.slice(5) : text) as { result?: Record<string, unknown> & { tools?: Array<{ name: string }>; content?: Array<{ text: string }>; isError?: boolean }; error?: unknown };
  };
  return { call, invoke, create, get, list };
}

describe('what an outside program can do', () => {
  it('exactly these six, so an order or a trading agent cannot even be asked for', async () => {
    const { call } = setup();
    expect((await call('tools/list')).result!.tools!.map((t) => t.name).sort()).toEqual(['backtest_choices', 'list_backtests', 'market_structure', 'past_in_numbers', 'read_backtest', 'run_backtest']);
  });

  it('the person is the one of the connection, whatever the program sends', async () => {
    const { call, create, get } = setup();
    await call('tools/call', { name: 'run_backtest', arguments: { strategyId: 's', symbol: 'NIFTY', timeframe: '1d', from: '2026-01-01', to: '2026-02-01', userId: 'somebody-else', feeRate: 0, sourceProfileId: 'x' } });
    expect(create).toHaveBeenCalledWith('me', { strategyId: 's', symbol: 'NIFTY', timeframe: '1d', startAt: '2026-01-01', endAt: '2026-02-01T23:59:59+05:30', label: 'From my own AI' });
    await call('tools/call', { name: 'read_backtest', arguments: { id: '6f1c1d7e-3f5b-4c1e-9d53-0a5f4a1b2c3d' } });
    expect(get).toHaveBeenLastCalledWith('me', '6f1c1d7e-3f5b-4c1e-9d53-0a5f4a1b2c3d');
  });

  it.each([['market_structure', { symbol: "NIFTY'; DROP" }], ['run_backtest', { strategyId: 's', symbol: 'NIFTY', timeframe: '1m', from: 'x', to: 'y' }], ['read_backtest', { id: '1' }]])('%s does not take anything it cannot use', async (name, args) => {
    const { call, invoke, create, get } = setup(), r = await call('tools/call', { name, arguments: args });
    expect(r.error ?? r.result!.isError).toBeTruthy();
    for (const f of [invoke, create, get]) expect(f).not.toHaveBeenCalled();
  });

  it('a reason meant for a person is passed on, a fault of ours is not', async () => {
    const { call, get } = setup(), ask = () => call('tools/call', { name: 'read_backtest', arguments: { id: '6f1c1d7e-3f5b-4c1e-9d53-0a5f4a1b2c3d' } });
    get.mockRejectedValueOnce(new BadRequestException('You already have 3 backtests queued.'));
    expect((await ask()).result).toMatchObject({ isError: true, content: [{ text: 'You already have 3 backtests queued.' }] });
    get.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    expect((await ask()).result).toMatchObject({ isError: true, content: [{ text: 'StartOva could not do this right now.' }] });
  });

  it('without a person there is no server', async () => {
    const { call, invoke } = setup();
    await call('tools/call', { name: 'market_structure', arguments: { symbol: 'NIFTY' } }, '').catch(() => null);
    expect(invoke).not.toHaveBeenCalled();
  });
});
