import { describe, expect, it } from 'vitest';
import { estimateCostUsd } from '../telemetry/instrument';
import { CHAT_MODELS, chatModel, createChoiceProviders } from './choice';

describe('the models a person can choose', () => {
  it('only a company whose key is filled in is connected', () => {
    expect([...createChoiceProviders({}).keys()]).toEqual([]);
    expect([...createChoiceProviders({ ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: '   ', XAI_API_KEY: 'k' }).keys()]).toEqual(['anthropic', 'xai']);
  });
  it('a key with a line break inside is no key: the error of a request would print it', () => {
    expect(createChoiceProviders({ OPENAI_API_KEY: 'sk-proj-abc\ndef' }).size).toBe(0);
  });
  it('free models are named as what they are, never as Claude', () => {
    expect([...createChoiceProviders({ FREELMAPI_API_KEY: 'k' }).keys()]).toEqual(['freellmapi']);
    expect(chatModel('auto')?.label).not.toMatch(/claude|gpt|grok/i);
  });
  it('a model is found by its exact name and by nothing else', () => {
    expect(chatModel('claude-sonnet-5-6')?.company).toBe('Anthropic');
    expect(chatModel('claude-sonnet-5-6 ')).toBeUndefined();
    expect(chatModel('toString')).toBeUndefined();
  });
  it.each(CHAT_MODELS.filter((m) => m.provider !== 'freellmapi').map((m) => [m.id] as const))('%s has a price, so its cost is never shown as nothing', (id) => {
    expect(estimateCostUsd(id, 1_000_000, 0)).toBeGreaterThan(0);
  });
  it('the cheaper memory counts: 9,000 read fresh, 15,000 from memory, 1,800 written', () => {
    expect(estimateCostUsd('gpt-6.2-sol', 24_000, 1_800, 15_000)).toBeCloseTo(0.0375, 6);
    expect(estimateCostUsd('grok-4.7', 24_000, 1_800, 15_000)).toBeCloseTo(0.0363, 6);
  });
});
