import { describe, expect, it } from 'vitest';
import { parseSseChunk, shouldPreferChat } from './chatClient';

describe('shouldPreferChat', () => {
  it('routes educational and analytical questions directly to Tara chat', () => {
    expect(shouldPreferChat('what is a fair value gap', 'analysis')).toBe(true);
    expect(shouldPreferChat('Why is NIFTY weak while Bank NIFTY holds up?', 'analysis')).toBe(true);
    expect(shouldPreferChat('compare IT and Pharma breadth', 'analysis')).toBe(true);
  });

  it('does not redirect commands or refusals', () => {
    expect(shouldPreferChat('open research', 'command')).toBe(false);
    expect(shouldPreferChat('should I buy NIFTY?', 'refusal')).toBe(false);
  });
});

describe('parseSseChunk', () => {
  it('reassembles events split across TCP chunks and handles CRLF', () => {
    const first = parseSseChunk('', 'event: meta\r\ndata: {"conversationId":"c1"}\r\n\r\nevent: tok');
    expect(first.events).toEqual([{ event: 'meta', data: { conversationId: 'c1' } }]);

    const second = parseSseChunk(first.remainder, 'en\r\ndata: {"delta":"hello "}\r\n\r\n');
    expect(second.events).toEqual([{ event: 'token', data: { delta: 'hello ' } }]);
    expect(second.remainder).toBe('');
  });
});
