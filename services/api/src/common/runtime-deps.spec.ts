import { describe, expect, it } from 'vitest';
import { llmAvailable, siblingHealthUrl, startovaAiHealthUrl } from './runtime-deps';

describe('llmAvailable', () => {
  it('is false when no provider key is set', () => {
    expect(llmAvailable({})).toBe(false);
  });

  it('is true when a configured provider key is present', () => {
    expect(llmAvailable({ ANTHROPIC_API_KEY: 'sk-ant-test-not-a-real-key' })).toBe(true);
  });
});

describe('health URLs', () => {
  it('uses the configured startova-ai URL', () => {
    expect(startovaAiHealthUrl({ STARTOVA_AI_SERVICE_URL: 'http://startova-ai:4020/' })).toBe(
      'http://startova-ai:4020/health',
    );
  });

  it('does not guess loopback in production', () => {
    expect(startovaAiHealthUrl({ NODE_ENV: 'production' })).toBeNull();
    expect(siblingHealthUrl('SENTINEL_SERVICE_URL', '4010', { NODE_ENV: 'production' })).toBeNull();
  });
});
