import { describe, expect, it } from 'vitest';
import { AssistantController } from './assistant.controller';
import type { AssistantService } from './assistant.service';

function controller(health: ReturnType<AssistantService['health']>) {
  return new AssistantController({ health: () => health } as AssistantService);
}

describe('AssistantController health', () => {
  it('answers 503 when definitions are missing', () => {
    let status = 200;
    const body = controller({
      ok: false,
      service: 'startova-ai',
      brain: 'missing-definitions',
      timestamp: 't',
    }).health({ status: (code) => { status = code; } });
    expect(status).toBe(503);
    expect(body.brain).toBe('missing-definitions');
  });

  it('answers 200 when the roster loaded and the LLM is merely unconfigured', () => {
    let status = 200;
    const body = controller({
      ok: true,
      service: 'startova-ai',
      brain: 'unconfigured',
      timestamp: 't',
    }).health({ status: (code) => { status = code; } });
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
  });
});
